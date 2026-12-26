import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  SkipForward,
  Upload,
  X,
} from 'lucide-react';
import {
  buildDefaultImageQuery,
  buildImageProxyUrl,
  buildSimplifiedImageQuery,
  fetchAndCompressRemoteImage,
  fetchTauriImageDataUrl,
  isHttpImageUrl,
  ProductImageCandidate,
  searchProductImages,
} from '../lib/imageSearch';
import { isTauriApp } from '../lib/localFolderSync';
import { compressProductPhotoBlob } from '../lib/localStore';

export interface ProductImageTarget {
  sku: string;
  name: string;
  liquorType?: string;
  category?: string;
  currentPhotoDataUrl?: string | null;
}

interface ProductImagePickerModalProps {
  mode: 'single' | 'batch';
  items: ProductImageTarget[];
  onClose: () => void;
  onSelectPhoto: (sku: string, dataUrl: string) => Promise<void> | void;
}

export const ProductImagePickerModal: React.FC<ProductImagePickerModalProps> = ({
  mode,
  items,
  onClose,
  onSelectPhoto,
}) => {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [batchCompleted, setBatchCompleted] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [savedBySku, setSavedBySku] = useState<Record<string, string>>({});

  const activeItem = items[currentIndex] ?? null;

  const [query, setQuery] = useState(() =>
    activeItem ? buildDefaultImageQuery(activeItem.name, activeItem.liquorType) : ''
  );
  const [results, setResults] = useState<ProductImageCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchWarning, setSearchWarning] = useState<string | null>(null);

  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [showUrlBar, setShowUrlBar] = useState(false);

  // Track thumbnails that failed direct load -> retry once via proxy -> hide if still broken
  const [proxiedThumbIds, setProxiedThumbIds] = useState<Record<string, true>>({});
  const [tauriThumbDataUrls, setTauriThumbDataUrls] = useState<Record<string, string>>({});
  const [brokenIds, setBrokenIds] = useState<Record<string, true>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const savedCount = useMemo(() => Object.keys(savedBySku).length, [savedBySku]);

  const currentAssignedPhoto = activeItem
    ? savedBySku[activeItem.sku] ?? activeItem.currentPhotoDataUrl ?? null
    : null;

  const visibleResults = useMemo(
    () => results.filter((item) => !brokenIds[item.id]),
    [results, brokenIds]
  );

  const runSearch = useCallback(async (searchText: string) => {
    const trimmed = searchText.replace(/\s+/g, ' ').trim();
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      setSearchWarning(null);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    setSearching(true);
    setSearchError(null);
    setSearchWarning(null);
    setApplyError(null);
    setProxiedThumbIds({});
    setTauriThumbDataUrls({});
    setBrokenIds({});

    try {
      const response = await searchProductImages(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      setResults(response.results);
      setSearchWarning(response.warning ?? null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setResults([]);
      setSearchError(
        err instanceof Error ? err.message : 'Unable to search for product images right now.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setSearching(false);
      }
    }
  }, []);

  // Automatically pre-fill & search whenever the active product changes
  useEffect(() => {
    if (!activeItem || batchCompleted) return;
    const defaultQuery = buildDefaultImageQuery(activeItem.name, activeItem.liquorType);
    setQuery(defaultQuery);
    setUrlInput('');
    setApplyError(null);
    setPasteNotice(null);
    void runSearch(defaultQuery);

    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [activeItem, batchCompleted, runSearch]);

  const commitPhotoDataUrl = useCallback(
    async (dataUrl: string, sourceTag: string) => {
      if (!activeItem) return;
      setApplyError(null);
      setPasteNotice(null);

      await onSelectPhoto(activeItem.sku, dataUrl);
      setSavedBySku((prev) => ({ ...prev, [activeItem.sku]: dataUrl }));

      if (mode === 'single') {
        onClose();
        return;
      }

      if (autoAdvance) {
        if (currentIndex + 1 < items.length) {
          setCurrentIndex((prev) => prev + 1);
        } else {
          setBatchCompleted(true);
        }
      } else {
        setPasteNotice(`Saved photo (${sourceTag}) for ${activeItem.name}.`);
      }
    },
    [activeItem, autoAdvance, currentIndex, items.length, mode, onClose, onSelectPhoto]
  );

  const handleSelectCandidate = useCallback(
    async (candidate: ProductImageCandidate) => {
      if (!activeItem || applyingId) return;
      setApplyingId(candidate.id);
      setApplyError(null);
      setPasteNotice(null);
      try {
        const compressed = await fetchAndCompressRemoteImage(
          candidate.imageUrl,
          candidate.thumbnailUrl
        );
        await commitPhotoDataUrl(compressed, candidate.sourceDomain || 'web search');
      } catch (err) {
        setApplyError(
          err instanceof Error
            ? err.message
            : 'Could not download that image. Try another result or paste an image.'
        );
      } finally {
        setApplyingId(null);
      }
    },
    [activeItem, applyingId, commitPhotoDataUrl]
  );

  const handleApplyUrl = useCallback(
    async (rawUrl: string) => {
      if (!activeItem || applyingId) return;
      const trimmed = rawUrl.trim();
      if (!isHttpImageUrl(trimmed)) {
        setApplyError('Please paste a valid http:// or https:// image link.');
        return;
      }

      setApplyingId('__url__');
      setApplyError(null);
      setPasteNotice(null);
      try {
        const compressed = await fetchAndCompressRemoteImage(trimmed);
        setUrlInput('');
        await commitPhotoDataUrl(compressed, 'image link');
      } catch (err) {
        setApplyError(
          err instanceof Error ? err.message : 'Unable to download an image from that link.'
        );
      } finally {
        setApplyingId(null);
      }
    },
    [activeItem, applyingId, commitPhotoDataUrl]
  );

  const handleBlobUpload = useCallback(
    async (blob: Blob, sourceLabel: string) => {
      if (!activeItem || applyingId) return;
      setApplyingId('__blob__');
      setApplyError(null);
      setPasteNotice(null);
      try {
        const compressed = await compressProductPhotoBlob(blob);
        await commitPhotoDataUrl(compressed, sourceLabel);
      } catch (err) {
        setApplyError(
          err instanceof Error ? err.message : 'Unable to process the pasted or selected image.'
        );
      } finally {
        setApplyingId(null);
      }
    },
    [activeItem, applyingId, commitPhotoDataUrl]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void handleBlobUpload(file, 'uploaded file');
  };

  const handleClipboardButtonClick = async () => {
    if (!activeItem || applyingId) return;
    setApplyError(null);
    setPasteNotice(null);

    try {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        const clipItems = await navigator.clipboard.read();
        for (const clipItem of clipItems) {
          const imgType = clipItem.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await clipItem.getType(imgType);
            await handleBlobUpload(blob, 'clipboard');
            return;
          }
        }
      }

      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
        const text = (await navigator.clipboard.readText()).trim();
        if (isHttpImageUrl(text)) {
          await handleApplyUrl(text);
          return;
        }
      }

      setPasteNotice('No image or link found in clipboard. Copy an image or press Ctrl+V.');
    } catch {
      setPasteNotice('Press Ctrl+V (or Cmd+V) anywhere in this window to paste a copied image or URL.');
    }
  };

  // Listen for Ctrl+V / Cmd+V image or URL pastes anywhere inside the modal
  useEffect(() => {
    if (batchCompleted || !activeItem) return;

    const handleWindowPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data) return;

      // Always intercept pasted image files regardless of focused input
      for (const item of Array.from(data.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleBlobUpload(file, 'clipboard');
            return;
          }
        }
      }

      // If not focused inside a text input, also intercept pasted http(s) image URLs
      const target = e.target as HTMLElement | null;
      const isTextField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isTextField) return;

      const text = data.getData('text/plain')?.trim() || '';
      if (isHttpImageUrl(text)) {
        e.preventDefault();
        void handleApplyUrl(text);
      }
    };

    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [activeItem, batchCompleted, handleApplyUrl, handleBlobUpload]);

  // Keyboard shortcuts: Escape closes, Left/Right navigate in batch mode when not typing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (mode !== 'batch' || batchCompleted || applyingId) return;
      const target = e.target as HTMLElement | null;
      const isTextField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (isTextField) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (currentIndex + 1 < items.length) {
          setCurrentIndex((prev) => prev + 1);
        } else {
          setBatchCompleted(true);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (currentIndex > 0) {
          setCurrentIndex((prev) => prev - 1);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [applyingId, batchCompleted, currentIndex, items.length, mode, onClose]);

  const handleThumbError = (candidate: ProductImageCandidate) => {
    if (!proxiedThumbIds[candidate.id]) {
      setProxiedThumbIds((prev) => ({ ...prev, [candidate.id]: true }));
      if (isTauriApp()) {
        void fetchTauriImageDataUrl(candidate.thumbnailUrl)
          .then((dataUrl) => {
            setTauriThumbDataUrls((prev) => ({ ...prev, [candidate.id]: dataUrl }));
          })
          .catch(() => {
            setBrokenIds((prev) => ({ ...prev, [candidate.id]: true }));
          });
      }
    } else {
      setBrokenIds((prev) => ({ ...prev, [candidate.id]: true }));
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handleTryNameOnly = () => {
    if (!activeItem) return;
    const simplified = buildSimplifiedImageQuery(activeItem.name);
    setQuery(simplified);
    void runSearch(simplified);
  };

  const handleSkipNext = () => {
    if (applyingId) return;
    if (currentIndex + 1 < items.length) {
      setCurrentIndex((prev) => prev + 1);
    } else {
      setBatchCompleted(true);
    }
  };

  const handlePrev = () => {
    if (applyingId) return;
    if (batchCompleted) {
      setBatchCompleted(false);
      setCurrentIndex(Math.max(0, items.length - 1));
      return;
    }
    if (currentIndex > 0) {
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const simplifiedCandidateQuery = activeItem ? buildSimplifiedImageQuery(activeItem.name) : '';
  const showNameOnlySuggestion =
    Boolean(activeItem) &&
    simplifiedCandidateQuery.length > 0 &&
    simplifiedCandidateQuery.toLowerCase() !== query.trim().toLowerCase();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-image-picker-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[92vh] bg-slate-50 border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-lg border border-slate-200 bg-white overflow-hidden shrink-0 flex items-center justify-center">
              {currentAssignedPhoto ? (
                <img
                  src={currentAssignedPhoto}
                  alt={activeItem?.name || 'Product preview'}
                  className="w-full h-full object-contain p-0.5"
                />
              ) : (
                <ImageIcon className="w-5 h-5 text-slate-300" />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <h2
                  id="product-image-picker-title"
                  className="text-base sm:text-lg font-bold text-slate-900 truncate"
                >
                  {batchCompleted
                    ? 'Missing Photos Complete'
                    : activeItem
                      ? activeItem.name
                      : 'Find Product Photo'}
                </h2>
                {mode === 'batch' && items.length > 0 && !batchCompleted && (
                  <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {currentIndex + 1} of {items.length.toLocaleString()} · {savedCount} saved
                  </span>
                )}
              </div>

              {!batchCompleted && activeItem && (
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  <span className="font-mono">{activeItem.sku}</span>
                  {activeItem.liquorType ? ` · ${activeItem.liquorType}` : ''}
                  {activeItem.category ? ` · ${activeItem.category}` : ''}
                  {savedBySku[activeItem.sku] ? ' · Photo assigned' : ''}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close image picker"
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Batch completion state */}
        {batchCompleted ? (
          <div className="flex-1 flex flex-col items-center justify-center px-6 py-14 text-center bg-white">
            <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 mb-4">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">
              {savedCount > 0
                ? `Added ${savedCount.toLocaleString()} product ${savedCount === 1 ? 'photo' : 'photos'}`
                : 'Reached the end of the queue'}
            </h3>
            <p className="text-sm text-slate-500 mt-1.5 max-w-md">
              Reviewed {items.length.toLocaleString()} missing-photo{' '}
              {items.length === 1 ? 'product' : 'products'}. Every saved photo is compressed and
              stored locally on this device.
            </p>
            <div className="mt-6 flex items-center gap-3">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={handlePrev}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Back to Last Item
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Search & Paste Controls */}
            <div className="bg-white border-b border-slate-200 px-5 py-3.5 space-y-2.5 shrink-0">
              <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search product name, brand, or liquor type..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={searching || !query.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {searching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  Search
                </button>

                <button
                  type="button"
                  disabled={Boolean(applyingId)}
                  onClick={() => void handleClipboardButtonClick()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Paste a copied image or image URL from your clipboard (or press Ctrl+V)"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Paste
                </button>

                <button
                  type="button"
                  aria-expanded={showUrlBar}
                  onClick={() => setShowUrlBar((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    showUrlBar
                      ? 'bg-blue-50 text-blue-800 border-blue-300'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:border-slate-400'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Paste URL
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={Boolean(applyingId)}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload
                </button>
              </form>

              {showUrlBar && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleApplyUrl(urlInput);
                      }
                    }}
                    placeholder="https://example.com/bottle-photo.jpg"
                    className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={Boolean(applyingId) || !urlInput.trim()}
                    onClick={() => void handleApplyUrl(urlInput)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {applyingId === '__url__' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Use Image Link
                  </button>
                </div>
              )}

              {(applyError || searchWarning || pasteNotice) && (
                <div
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-xs border ${
                    applyError
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : searchWarning
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {applyError || searchWarning ? (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">{applyError || searchWarning || pasteNotice}</span>
                  </div>
                  {applyingId === '__blob__' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  )}
                </div>
              )}
            </div>

            {/* Results Grid Viewport */}
            <div className="flex-1 overflow-y-auto p-5">
              {searching ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                  {Array.from({ length: 12 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="bg-white border border-slate-200 rounded-lg overflow-hidden animate-pulse"
                    >
                      <div className="aspect-[4/3] bg-slate-100" />
                      <div className="px-2.5 py-2 border-t border-slate-100 space-y-1.5">
                        <div className="h-3 w-3/4 bg-slate-100 rounded" />
                        <div className="h-2.5 w-1/2 bg-slate-100 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : searchError ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto my-6">
                  <AlertCircle className="w-8 h-8 text-red-600 mx-auto mb-3" />
                  <h3 className="text-sm font-semibold text-slate-900">Image search unavailable</h3>
                  <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{searchError}</p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void runSearch(query)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Search
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowUrlBar(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Paste Image URL
                    </button>
                  </div>
                </div>
              ) : visibleResults.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto my-6">
                  <ImageIcon className="w-8 h-8 text-slate-300 mx-auto mb-3" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    No matching photos found
                  </h3>
                  <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                    Try shortening the search terms, or paste a copied bottle photo with Ctrl+V.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                    {showNameOnlySuggestion && (
                      <button
                        type="button"
                        onClick={handleTryNameOnly}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" />
                        Try &ldquo;{simplifiedCandidateQuery}&rdquo;
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Local Photo
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span>
                      Click any image to download and save locally
                      {mode === 'batch' && autoAdvance ? ' and advance to the next item' : ''}.
                    </span>
                    <div className="flex items-center gap-3">
                      {showNameOnlySuggestion && (
                        <button
                          type="button"
                          onClick={handleTryNameOnly}
                          className="text-blue-700 hover:underline font-medium cursor-pointer"
                        >
                          Search &ldquo;{simplifiedCandidateQuery}&rdquo;
                        </button>
                      )}
                      <span className="font-mono tabular-nums">
                        {visibleResults.length} results
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                    {visibleResults.map((candidate) => {
                      const isApplying = applyingId === candidate.id;
                      const thumbSrc = proxiedThumbIds[candidate.id]
                        ? isTauriApp()
                          ? tauriThumbDataUrls[candidate.id] || candidate.thumbnailUrl
                          : buildImageProxyUrl(candidate.thumbnailUrl)
                        : candidate.thumbnailUrl;

                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          disabled={Boolean(applyingId)}
                          onClick={() => void handleSelectCandidate(candidate)}
                          className={`group relative text-left bg-white border rounded-lg overflow-hidden transition-colors focus-visible:outline-2 focus-visible:outline-blue-700 cursor-pointer disabled:cursor-wait ${
                            isApplying
                              ? 'border-blue-600 ring-2 ring-blue-600/20'
                              : 'border-slate-200 hover:border-blue-600'
                          }`}
                        >
                          <div className="aspect-[4/3] bg-white p-2.5 flex items-center justify-center relative overflow-hidden">
                            <img
                              src={thumbSrc}
                              alt={candidate.title || activeItem?.name || 'Product candidate'}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              onError={() => handleThumbError(candidate)}
                              className="max-w-full max-h-full object-contain transition-transform duration-150 group-hover:scale-[1.03]"
                            />

                            {/* Hover or saving overlay */}
                            {isApplying ? (
                              <div className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center gap-1.5 text-white">
                                <Loader2 className="w-5 h-5 animate-spin" />
                                <span className="text-xs font-semibold">Saving...</span>
                              </div>
                            ) : (
                              <div className="absolute inset-x-2 bottom-2 opacity-0 group-hover:opacity-100 transition-opacity flex justify-end pointer-events-none">
                                <span className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded-md shadow-sm">
                                  Select
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="px-2.5 py-2 border-t border-slate-100 bg-slate-50/70">
                            <p className="text-[11px] font-medium text-slate-800 truncate">
                              {candidate.title || candidate.sourceDomain || 'Product image'}
                            </p>
                            <p className="text-[10px] text-slate-500 mt-0.5 flex items-center justify-between gap-2 truncate">
                              <span className="truncate">{candidate.sourceDomain || 'web'}</span>
                              {candidate.width > 0 && candidate.height > 0 && (
                                <span className="font-mono tabular-nums shrink-0">
                                  {candidate.width}×{candidate.height}
                                </span>
                              )}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="bg-white border-t border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {mode === 'batch' ? (
                <>
                  <div className="flex items-center gap-4">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoAdvance}
                        onChange={(e) => setAutoAdvance(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 accent-blue-700"
                      />
                      <span>Auto-advance after picking</span>
                    </label>
                    <span className="hidden md:inline text-[11px] text-slate-400">
                      Tip: Press Ctrl+V to paste a copied photo or link · ← / → to navigate
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={currentIndex === 0 || Boolean(applyingId)}
                      onClick={handlePrev}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(applyingId)}
                      onClick={handleSkipNext}
                      className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>{currentIndex + 1 >= items.length ? 'Finish' : 'Skip'}</span>
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="text-[11px] text-slate-500">
                    Tip: You can also press Ctrl+V (or Cmd+V) to paste any copied image or image URL.
                  </span>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
