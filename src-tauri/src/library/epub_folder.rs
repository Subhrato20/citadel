use std::{
    collections::HashMap,
    fs::{self, Metadata},
    hash::{DefaultHasher, Hash, Hasher},
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use chrono::{DateTime, Utc};
use citadel_core::path_to_asset_url;
use libcalibre::book_file;
use serde::Serialize;
use tauri::Manager;

use crate::state::CitadelState;

use super::staging::cover_preview;

pub const COVER_DIR: &str = "epub-folder-covers";

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FolderEpub {
    path: String,
    name: String,
    title: String,
    author_names: Vec<String>,
    credits: Vec<(String, String)>,
    publisher: Option<String>,
    language: Option<String>,
    tags: Vec<String>,
    modified_at: Option<String>,
    cover_url: Option<String>,
    revision: String,
}

struct CachedEpub {
    book: FolderEpub,
    cover: Option<PathBuf>,
}

type Folder = HashMap<PathBuf, CachedEpub>;

pub struct EpubFolderIndex {
    cover_dir: PathBuf,
    folders: Mutex<HashMap<PathBuf, Folder>>,
}

impl EpubFolderIndex {
    pub fn new(cover_dir: PathBuf) -> Self {
        let _ = fs::remove_dir_all(&cover_dir);
        Self {
            cover_dir,
            folders: Mutex::new(HashMap::new()),
        }
    }

    fn scan(&self, root: &Path) -> io::Result<Vec<FolderEpub>> {
        if !root.is_absolute() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Choose a folder by its absolute path",
            ));
        }
        if !fs::symlink_metadata(root)?.is_dir() {
            return Err(io::Error::new(
                io::ErrorKind::NotADirectory,
                "The selected path isn't a folder",
            ));
        }
        let mut folders = self
            .folders
            .lock()
            .map_err(|_| io::Error::other("Folder index is unavailable"))?;
        let files = epub_files(root)?;
        let cached = folders.entry(root.to_owned()).or_default();
        let mut retained = HashMap::with_capacity(files.len());
        let mut books = Vec::with_capacity(files.len());
        for (path, metadata) in files {
            let revision = revision(&metadata);
            let previous = cached.remove(&path);
            let entry = match previous {
                Some(entry) if entry.book.revision == revision => Some(entry),
                previous => {
                    if let Some(old) = previous {
                        remove_cover(old);
                    }
                    self.read_book(&path, &metadata, revision)
                }
            };
            if let Some(entry) = entry {
                books.push(entry.book.clone());
                retained.insert(path, entry);
            }
        }
        for (_, removed) in cached.drain() {
            remove_cover(removed);
        }
        *cached = retained;
        Ok(books)
    }

    fn read_book(&self, path: &Path, metadata: &Metadata, revision: String) -> Option<CachedEpub> {
        let source_path = path.to_str()?.to_owned();
        let name = path.file_name()?.to_str()?.to_owned();
        let book = book_file::read_metadata(path);
        let cover = book
            .as_ref()
            .filter(|book| book.has_cover)
            .and_then(|_| book_file::cover_image_data(path))
            .and_then(cover_preview)
            .and_then(|bytes| self.save_cover(&bytes));
        let modified_at = metadata
            .modified()
            .ok()
            .map(|time| DateTime::<Utc>::from(time).to_rfc3339());
        let cover_url = cover.as_deref().map(path_to_asset_url);
        let title = book
            .as_ref()
            .and_then(|book| book.title.clone())
            .or_else(|| path.file_stem()?.to_str().map(str::to_owned))
            .unwrap_or_else(|| name.clone());
        let credits = book_file::read_epub_credits(path);
        let author_names = credits
            .iter()
            .filter(|(_, role)| role == "aut")
            .map(|(name, _)| name.clone())
            .collect();
        let (publisher, language, tags) = match book {
            Some(book) => (book.publisher, book.language, book.tags),
            None => Default::default(),
        };
        Some(CachedEpub {
            book: FolderEpub {
                path: source_path,
                name,
                title,
                author_names,
                credits,
                publisher,
                language,
                tags,
                modified_at,
                cover_url,
                revision,
            },
            cover,
        })
    }

    fn save_cover(&self, bytes: &[u8]) -> Option<PathBuf> {
        fs::create_dir_all(&self.cover_dir).ok()?;
        let target = self.cover_dir.join(format!("{}.jpg", uuid::Uuid::new_v4()));
        target.to_str()?;
        fs::write(&target, bytes).ok()?;
        Some(target)
    }
}

fn epub_files(root: &Path) -> io::Result<Vec<(PathBuf, Metadata)>> {
    let mut found = Vec::new();
    let mut directories = vec![root.to_owned()];
    while let Some(directory) = directories.pop() {
        let entries = fs::read_dir(&directory);
        let entries = match entries {
            Err(error) if directory != root && error.kind() == io::ErrorKind::NotFound => continue,
            otherwise => otherwise?,
        };
        for entry in entries {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') {
                continue;
            }

            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() {
                if ["Cache", "Caches", "__MACOSX"]
                    .iter()
                    .any(|ignored| name.eq_ignore_ascii_case(ignored))
                {
                    continue;
                }
                if !libcalibre::is_library(&path) {
                    directories.push(path);
                }
            } else if kind.is_file()
                && path
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("epub"))
            {
                match entry.metadata() {
                    Ok(metadata) if metadata.is_file() => found.push((path, metadata)),
                    Ok(_) => {}
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) => return Err(error),
                }
            }
        }
    }
    found.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    Ok(found)
}

fn revision(metadata: &Metadata) -> String {
    let mut hasher = DefaultHasher::new();
    metadata.len().hash(&mut hasher);
    metadata.modified().ok().hash(&mut hasher);
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;

        metadata.dev().hash(&mut hasher);
        metadata.ino().hash(&mut hasher);
        metadata.ctime().hash(&mut hasher);
        metadata.ctime_nsec().hash(&mut hasher);
    }
    format!("{:016x}", hasher.finish())
}

fn remove_cover(entry: CachedEpub) {
    if let Some(cover) = entry.cover {
        let _ = fs::remove_file(cover);
    }
}

async fn scan(handle: tauri::AppHandle, path: String) -> Result<Vec<FolderEpub>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        handle
            .state::<EpubFolderIndex>()
            .scan(Path::new(&path))
            .map_err(|error| format!("Couldn't read EPUB folder: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn clb_query_epub_folder(
    handle: tauri::AppHandle,
    path: String,
) -> Result<Vec<FolderEpub>, String> {
    scan(handle, path).await
}

#[tauri::command]
#[specta::specta]
pub async fn clb_cmd_open_epub_folder(
    handle: tauri::AppHandle,
    path: String,
) -> Result<Vec<FolderEpub>, String> {
    let books = scan(handle.clone(), path).await?;
    handle.state::<citadel_opds::OpdsService>().stop().await;
    handle.state::<CitadelState>().clear_calibre_library();
    Ok(books)
}

#[cfg(test)]
mod tests {
    use std::{fs, io};

    use super::EpubFolderIndex;

    #[test]
    fn scans_only_original_epub_files_in_the_folder_and_its_subfolders() {
        let folder = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let index = EpubFolderIndex::new(cache.path().join("covers"));
        let nested = folder.path().join("Nested");
        let calibre = folder.path().join("Calibre Library");
        fs::create_dir(&nested).unwrap();
        fs::create_dir(&calibre).unwrap();
        fs::write(folder.path().join("Unknown.epub"), "filename fallback").unwrap();
        fs::write(nested.join("Another.EPUB"), "another EPUB").unwrap();
        fs::write(nested.join("Ignored.pdf"), "not an EPUB").unwrap();
        fs::write(calibre.join("metadata.db"), "Calibre index").unwrap();
        fs::write(calibre.join("Managed.epub"), "Calibre book").unwrap();

        let books = index.scan(folder.path()).unwrap();
        assert_eq!(books.len(), 2);
        assert_eq!(books[0].path, nested.join("Another.EPUB").to_str().unwrap());
        assert_eq!(books[1].name, "Unknown.epub");
        assert_eq!(books[1].title, "Unknown");
        assert!(books[1].cover_url.is_none());
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 3);
    }

    #[test]
    fn skips_macos_sidecars_and_cache_folders() {
        let folder = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let index = EpubFolderIndex::new(cache.path().join("covers"));
        for name in [".cache", "Cache", "Caches", "__MACOSX", "Novels"] {
            fs::create_dir(folder.path().join(name)).unwrap();
            fs::write(folder.path().join(name).join("Book.epub"), "ebook").unwrap();
        }
        fs::write(folder.path().join("._Book.epub"), "AppleDouble").unwrap();

        let books = index.scan(folder.path()).unwrap();
        assert_eq!(books.len(), 1);
        assert_eq!(
            books[0].path,
            folder.path().join("Novels/Book.epub").to_str().unwrap()
        );
        assert!(folder.path().join("._Book.epub").exists());
    }

    #[test]
    fn successive_scans_reflect_add_edits_and_removals() {
        let folder = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let index = EpubFolderIndex::new(cache.path().join("covers"));
        let first = folder.path().join("First.epub");
        let second = folder.path().join("Second.epub");

        assert!(index.scan(folder.path()).unwrap().is_empty());
        fs::write(&first, "original").unwrap();
        let original = index.scan(folder.path()).unwrap().pop().unwrap();
        let unchanged = index.scan(folder.path()).unwrap().pop().unwrap();
        assert_eq!(original.revision, unchanged.revision);
        fs::write(&first, "changed file").unwrap();
        fs::write(&second, "new file").unwrap();
        let changed = index.scan(folder.path()).unwrap();
        assert_eq!(changed.len(), 2);
        assert_eq!(changed[0].path, original.path);
        assert_ne!(changed[0].revision, original.revision);
        fs::remove_file(&first).unwrap();
        let remaining = index.scan(folder.path()).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].path, second.to_str().unwrap());
    }

    #[test]
    fn reports_a_missing_root_as_an_error() {
        let folder = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let index = EpubFolderIndex::new(cache.path().join("covers"));

        assert_eq!(
            index
                .scan(&folder.path().join("missing"))
                .err()
                .unwrap()
                .kind(),
            io::ErrorKind::NotFound,
        );
    }

    #[cfg(unix)]
    #[test]
    fn skips_symlinked_books_and_subfolders() {
        use std::os::unix::fs::symlink;

        let folder = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let cache = tempfile::tempdir().unwrap();
        let index = EpubFolderIndex::new(cache.path().join("covers"));
        let external_book = outside.path().join("External.epub");
        fs::write(&external_book, "outside").unwrap();
        symlink(&external_book, folder.path().join("Linked.epub")).unwrap();
        symlink(outside.path(), folder.path().join("Linked")).unwrap();

        assert!(index.scan(folder.path()).unwrap().is_empty());
    }
}
