fn main() {
    if let Ok(repo) = std::env::var("GITHUB_REPOSITORY") {
        let trimmed = repo.trim();
        if !trimmed.is_empty() {
            println!("cargo:rustc-env=APP_GITHUB_REPO={trimmed}");
        }
    }
    tauri_build::build()
}
