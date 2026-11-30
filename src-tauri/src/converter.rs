use tauri::AppHandle;
use tauri::Manager;

use crate::x2t_task::{self, FONT_CACHE_ERROR};

// A conversion to Editor.bin (8192) takes the path of an EditorInput: the copy
// prepare_editor_input checked.
pub async fn convert_file(
    app: &AppHandle,
    input: &str,
    output: &str,
    format_from: i32,
    format_to: i32,
    temp_dir: &str,
    text_options: Option<crate::text_import::TextOptions>,
    // The locale chosen in the spreadsheet editor: only the PDF export reads
    // it.
    pdf_lcid: Option<u32>,
) -> Result<String, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let binaries_dir = resource_dir.join("binaries");

    if format_to == 513 {
        let input = input.to_string();
        let output = output.to_string();
        let temp_dir = std::path::PathBuf::from(temp_dir);
        return run_pdf_job(app, binaries_dir, move |binaries_dir, exe_dir, fontdata| {
            x2t_task::convert_to_pdf(
                binaries_dir,
                exe_dir,
                &input,
                &output,
                &temp_dir,
                fontdata,
                &log_pdf,
                pdf_lcid,
            )
        })
        .await;
    }

    // Only set for CSV and TXT: x2t will not read them without an encoding
    // and, for CSV, a delimiter (exit 89), and writes with these too.
    let mut extra = text_options
        .map(|options| options.xml_elements())
        .unwrap_or_default();
    // The generation this process holds until it ends, the one its editor
    // reads; before it is ready, and for a spreadsheet, x2t scans the system
    // fonts as before.
    let font_dir = app
        .state::<crate::file_ops::AppState>()
        .fonts
        .generation_dir();
    log_editor_bin_fonts(format_from, format_to, font_dir.as_deref());
    extra.push_str(&x2t_task::editor_bin_font_dir_xml(
        format_from,
        format_to,
        font_dir.as_deref(),
    ));

    let binaries = binaries_dir.clone();
    let x2t = x2t_task::find_x2t(&binaries, crate::app_exe_dir().as_deref())?;
    let input = std::path::PathBuf::from(input);
    let output = std::path::PathBuf::from(output);
    let work = std::path::PathBuf::from(temp_dir);
    tauri::async_runtime::spawn_blocking(move || {
        crate::document_engine::run_x2t(
            &x2t, &binaries, &input, &output, &work, format_to, &extra,
        )?;
        Ok("ok".to_owned())
    })
    .await
    .map_err(|error| format!("x2t task failed: {error}"))?
}

// Applies the PDF editor's changes to `source_pdf` and writes the result to
// `output`. The changes are in changes/ next to `source_pdf`.
pub async fn apply_pdf_changes(
    app: &AppHandle,
    source_pdf: &std::path::Path,
    output: &std::path::Path,
    temp_dir: &std::path::Path,
) -> Result<String, String> {
    let resource_dir = app.path().resource_dir().map_err(|e| e.to_string())?;
    let source_pdf = source_pdf.to_string_lossy().into_owned();
    let output = output.to_string_lossy().into_owned();
    let temp_dir = temp_dir.to_path_buf();
    run_pdf_job(
        app,
        resource_dir.join("binaries"),
        move |binaries_dir, exe_dir, fontdata| {
            x2t_task::apply_pdf_changes(
                binaries_dir,
                exe_dir,
                &source_pdf,
                &output,
                &temp_dir,
                fontdata,
                &log_pdf,
            )
        },
    )
    .await
}

// Runs an x2t job that writes a PDF, handing it the font cache generation it
// reads: the one this instance's editor shows, or else one held for this job.
async fn run_pdf_job<F>(
    app: &AppHandle,
    binaries_dir: std::path::PathBuf,
    job: F,
) -> Result<String, String>
where
    F: FnOnce(
            &std::path::Path,
            Option<&std::path::Path>,
            &std::path::Path,
        ) -> Result<String, String>
        + Send
        + 'static,
{
    let (font_root, instance_id, fonts) = {
        let state = app.state::<crate::file_ops::AppState>();
        (
            state.font_root.clone(),
            state.instance.id.clone(),
            state.fonts.clone(),
        )
    };
    let exe_dir = crate::app_exe_dir();
    // Building the font cache can wait up to FONT_CACHE_WAIT and x2t takes
    // seconds: neither should hold a thread of the async runtime.
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(fontdata) = fonts.generation_dir() {
            return job(&binaries_dir, exe_dir.as_deref(), &fontdata);
        }
        let generation = ensure_pdf_font_cache(
            &font_root,
            &instance_id,
            |fontdata: &std::path::Path| crate::generate_fonts(fontdata, &binaries_dir),
            crate::FONT_CACHE_WAIT,
            crate::FONT_CACHE_POLL,
        )?;
        job(&binaries_dir, exe_dir.as_deref(), generation.dir())
    })
    .await
    .map_err(|e| format!("PDF conversion task failed: {}", e))?
}

fn log_pdf(msg: &str) {
    crate::temp_layout::append_log(&format!("[PDF] {}", msg));
}

fn log_editor_bin_fonts(format_from: i32, format_to: i32, font_dir: Option<&std::path::Path>) {
    if format_to != x2t_task::EDITOR_BIN_FORMAT {
        return;
    }
    let source = editor_bin_fonts_source(format_from, font_dir);
    crate::temp_layout::append_log(&format!("[X2T] Editor.bin fonts={}", source));
}

// The same choice as x2t_task::editor_bin_font_dir_xml, in words.
fn editor_bin_fonts_source(format_from: i32, font_dir: Option<&std::path::Path>) -> &'static str {
    if x2t_task::is_spreadsheet_format(format_from) {
        return "system fonts (spreadsheet)";
    }
    if font_dir.is_none() {
        return "system fonts (no font cache yet)";
    }
    "font cache"
}

// Without the font cache x2t still exits 0 but the PDF loses its text: the font
// list bundled with the app has no font selection table, and the renderer
// needs one. So a missing cache is built here, and without it there is no PDF.
fn ensure_pdf_font_cache(
    font_root: &std::path::Path,
    instance_id: &str,
    generate: impl FnOnce(&std::path::Path) -> bool,
    wait: std::time::Duration,
    poll: std::time::Duration,
) -> Result<crate::temp_layout::FontGeneration, String> {
    if let Some(generation) = crate::temp_layout::current_font_generation(font_root) {
        return Ok(generation);
    }
    log_pdf("font cache missing, building it before the export");
    let outcome =
        crate::temp_layout::ensure_font_cache(font_root, instance_id, generate, wait, poll);
    use crate::temp_layout::FontCache;
    match outcome {
        FontCache::Ready(generation)
        | FontCache::Generated(generation)
        | FontCache::GeneratedByOther(generation) => {
            log_pdf(&format!("font cache ready: {:?}", generation));
            Ok(generation)
        }
        failed => {
            let error = format!(
                "{}: the font cache could not be built ({:?})",
                FONT_CACHE_ERROR, failed
            );
            log_pdf(&error);
            Err(error)
        }
    }
}

pub use crate::editor_input::{prepare_editor_input_in, volume_of, CopyPlaces, Spill, Volume};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::x2t_task::pdf_font_list;

    const WAIT: std::time::Duration = std::time::Duration::from_secs(5);
    const POLL: std::time::Duration = std::time::Duration::from_millis(10);

    fn scratch_root() -> std::path::PathBuf {
        use std::sync::atomic::{AtomicU32, Ordering};
        static COUNTER: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "eo-converter-test-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    // A temp root whose font cache is missing, next to an app folder whose
    // binaries/ holds the bundled list, as an installed app has.
    fn root_without_cache() -> (std::path::PathBuf, std::path::PathBuf) {
        let base = scratch_root();
        let root = base.join("temp");
        std::fs::create_dir_all(&root).unwrap();
        let binaries = base.join("binaries");
        std::fs::create_dir_all(&binaries).unwrap();
        std::fs::write(binaries.join("AllFonts.js"), b"bundled").unwrap();
        (base, root)
    }

    fn write_cache(fontdata: &std::path::Path, contents: &[u8]) {
        std::fs::create_dir_all(fontdata).unwrap();
        std::fs::write(fontdata.join("AllFonts.js"), contents).unwrap();
        std::fs::write(fontdata.join("font_selection.bin"), contents).unwrap();
    }

    // A generation an earlier start built, no longer held. Returns its folder.
    fn built_cache(root: &std::path::Path, contents: &[u8]) -> std::path::PathBuf {
        let outcome = crate::temp_layout::ensure_font_cache(
            root,
            "0-1",
            |dir: &std::path::Path| {
                write_cache(dir, contents);
                true
            },
            WAIT,
            POLL,
        );
        let crate::temp_layout::FontCache::Generated(generation) = outcome else {
            panic!("not built: {:?}", outcome);
        };
        generation.dir().to_path_buf()
    }

    // What convert_file does before x2t runs: the font list the PDF would be
    // made with, read, or the error that stops the export.
    fn pdf_list_for_export(
        root: &std::path::Path,
        generate: impl FnOnce(&std::path::Path) -> bool,
        wait: std::time::Duration,
    ) -> Result<Vec<u8>, String> {
        let generation = ensure_pdf_font_cache(root, "1-1", generate, wait, POLL)?;
        let list = pdf_font_list(generation.dir())?;
        Ok(std::fs::read(list).unwrap())
    }

    #[test]
    fn an_existing_font_cache_is_used_without_building_it() {
        let (base, root) = root_without_cache();
        built_cache(&root, b"cache");

        let list = pdf_list_for_export(&root, |_: &std::path::Path| panic!("built again"), WAIT);

        assert_eq!(list, Ok(b"cache".to_vec()));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_missing_font_cache_is_built_before_the_pdf() {
        let (base, root) = root_without_cache();

        let list = pdf_list_for_export(
            &root,
            |fontdata: &std::path::Path| {
                write_cache(fontdata, b"new");
                true
            },
            WAIT,
        );

        assert_eq!(list, Ok(b"new".to_vec()));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn no_pdf_when_the_font_cache_cannot_be_built() {
        let (base, root) = root_without_cache();

        let list = pdf_list_for_export(&root, |_: &std::path::Path| false, WAIT);

        let error = list.expect_err("a PDF without the font cache loses its text");
        assert!(error.starts_with(FONT_CACHE_ERROR), "{}", error);
        assert!(error.contains("Failed"), "{}", error);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn no_pdf_when_another_instance_keeps_building_past_the_wait() {
        let (base, root) = root_without_cache();
        let _held = crate::temp_layout::take_lock(&root.join("fonts.lock")).unwrap();

        let list = pdf_list_for_export(
            &root,
            |_: &std::path::Path| panic!("built while another instance holds the lock"),
            std::time::Duration::from_millis(200),
        );

        let error = list.expect_err("a PDF without the font cache loses its text");
        assert!(error.starts_with(FONT_CACHE_ERROR), "{}", error);
        assert!(error.contains("GaveUp"), "{}", error);
        let _ = std::fs::remove_dir_all(&base);
    }

    // A generation that lost font_selection.bin is incomplete: a new one is
    // built, not that one used.
    #[test]
    fn a_cache_without_its_selection_file_is_rebuilt() {
        let (base, root) = root_without_cache();
        let old = built_cache(&root, b"old");
        std::fs::remove_file(old.join("font_selection.bin")).unwrap();

        assert!(crate::temp_layout::current_font_generation(&root).is_none());
        let list = pdf_list_for_export(
            &root,
            |fontdata: &std::path::Path| {
                write_cache(fontdata, b"new");
                true
            },
            WAIT,
        );

        assert_eq!(list, Ok(b"new".to_vec()));
        let current = crate::temp_layout::current_font_generation(&root).unwrap();
        assert_eq!(
            std::fs::read(current.dir().join("font_selection.bin")).unwrap(),
            b"new"
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    // The files land but the run still fails (here its marker cannot be
    // written): the generation is not published, so nothing passes for ready.
    #[test]
    fn no_pdf_when_the_new_generation_cannot_be_published() {
        let (base, root) = root_without_cache();

        let list = pdf_list_for_export(
            &root,
            |fontdata: &std::path::Path| {
                write_cache(fontdata, b"new");
                // The marker is renamed into place; a folder there refuses it.
                std::fs::create_dir(fontdata.join(crate::temp_layout::FONTS_MARKER)).unwrap();
                true
            },
            WAIT,
        );

        assert!(crate::temp_layout::current_font_generation(&root).is_none());
        let error = list.expect_err("a failed build is not a usable cache");
        assert!(error.starts_with(FONT_CACHE_ERROR), "{}", error);
        assert!(error.contains("Failed"), "{}", error);
        let _ = std::fs::remove_dir_all(&base);
    }
}
