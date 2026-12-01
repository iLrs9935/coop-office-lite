//! Desktop font checks and explicit, atomic OOXML replacement copies.
use crate::{
    document_engine::{allfonts, package},
    file_ops::AppState,
    path_grants::{GrantKind, GrantedFile},
};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tauri::State;
use tauri_plugin_dialog::DialogExt;

fn kind(path: &Path) -> Result<&'static str, String> {
    match path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "pptx" | "potx" => Ok("presentation"),
        "docx" | "dotx" => Ok("document"),
        "xlsx" | "xltx" => Ok("spreadsheet"),
        _ => Err("font-format-unsupported".into()),
    }
}
fn installed(state: &AppState) -> Result<Vec<String>, String> {
    let cache = state
        .fonts
        .generated_list()
        .ok_or("font-cache-unavailable")?;
    let list = allfonts::parse(&std::fs::read_to_string(cache).map_err(|e| e.to_string())?)?;
    let mut names = list.infos.into_iter().map(|f| f.name).collect::<Vec<_>>();
    names.sort_by_key(|a| a.to_lowercase());
    names.dedup();
    Ok(names)
}
fn current(state: &AppState) -> Result<PathBuf, String> {
    state
        .current_file
        .lock()
        .unwrap()
        .clone()
        .ok_or("font-no-document".into())
}
fn references(path: &Path) -> Result<Value, String> {
    package::extract(path, kind(path)?)
        .map(|v| v["fonts"].clone())
        .map_err(|e| e.message)
}
fn embedded(path: &Path) -> Result<Vec<String>, String> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    let mut found = BTreeSet::new();
    for part in ["ppt/presentation.xml", "word/fontTable.xml"] {
        if let Ok(mut entry) = archive.by_name(part) {
            if entry.size() > 32 * 1024 * 1024 {
                return Err("font-xml-too-large".into());
            }
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            strip_embeddings(
                &bytes,
                &BTreeMap::new(),
                part.starts_with("word/"),
                &mut found,
            )?;
        }
    }
    Ok(found.into_iter().collect())
}

// Remove a replaced family's registration, preserving all other embedded fonts
// and their binary assets. Orphaned assets remain byte-identical in the copy.
fn strip_embeddings(
    bytes: &[u8],
    mappings: &BTreeMap<String, String>,
    word: bool,
    found: &mut BTreeSet<String>,
) -> Result<Vec<u8>, String> {
    use quick_xml::{events::Event, Reader, Writer};
    let mut reader = Reader::from_reader(bytes);
    let mut writer = Writer::new(Vec::new());
    loop {
        let event = reader.read_event().map_err(|e| e.to_string())?;
        if matches!(event, Event::Eof) {
            break;
        }
        let candidate = matches!(&event,Event::Start(e) if e.local_name().as_ref()==if word { b"font".as_slice() } else { b"embeddedFont".as_slice() });
        if !candidate {
            writer.write_event(event).map_err(|e| e.to_string())?;
            continue;
        }
        let mut events = vec![event.into_owned()];
        let mut depth = 1;
        while depth > 0 {
            let event = reader.read_event().map_err(|e| e.to_string())?.into_owned();
            match event {
                Event::Start(_) => depth += 1,
                Event::End(_) => depth -= 1,
                Event::Eof => return Err("font-invalid-xml".into()),
                _ => {}
            }
            events.push(event);
        }
        let mut family = None;
        let mut has_embed = false;
        for event in &events {
            if let Event::Start(e) | Event::Empty(e) = event {
                let local = e.local_name();
                if local.as_ref().starts_with(b"embed") && local.as_ref() != b"embeddedFont" {
                    has_embed = true;
                }
                if local.as_ref() == b"font" {
                    for a in e.attributes() {
                        let a = a.map_err(|e| e.to_string())?;
                        if matches!(a.key.local_name().as_ref(), b"typeface" | b"name") {
                            family = Some(
                                a.decode_and_unescape_value(reader.decoder())
                                    .map_err(|e| e.to_string())?
                                    .into_owned(),
                            );
                        }
                    }
                }
            }
        }
        if let Some(name) = family {
            if !word || has_embed {
                found.insert(name.clone());
            }
            if mappings.contains_key(&name.to_lowercase()) {
                continue;
            }
        }
        for event in events {
            writer.write_event(event).map_err(|e| e.to_string())?;
        }
    }
    Ok(writer.into_inner())
}

#[tauri::command]
pub async fn document_font_report(state: State<'_, AppState>) -> Result<Value, String> {
    let path = current(&state)?;
    let families = installed(&state)?;
    let embedded = embedded(&path)?;
    let inspected = path.clone();
    let fonts = tauri::async_runtime::spawn_blocking(move || references(&inspected))
        .await
        .map_err(|e| e.to_string())??;
    let names = families
        .iter()
        .map(|s| s.to_lowercase())
        .collect::<BTreeSet<_>>();
    let missing = fonts["references"]
        .as_array()
        .unwrap_or(&Vec::new())
        .iter()
        .filter_map(|f| f["family"].as_str())
        .filter(|f| !names.contains(&f.to_lowercase()))
        .map(str::to_owned)
        .collect::<Vec<_>>();
    if current(&state)? != path {
        return Err("font-document-changed".into());
    }
    let file = state.grants.grant(path, GrantKind::Open);
    Ok(
        json!({"file":file,"installed":families,"missing":missing,"references":fonts["references"],"unresolved":fonts["unresolved_theme_references"],"embedded":embedded}),
    )
}

// Replace only font-valued attributes, never ordinary text or media. All parts
// (including slide masters, chart text and themes) are processed simultaneously.
fn replace_xml(
    bytes: &[u8],
    mappings: &BTreeMap<String, String>,
) -> Result<(Vec<u8>, usize), String> {
    use quick_xml::{
        events::{BytesStart, Event},
        Reader, Writer,
    };
    let mut reader = Reader::from_reader(bytes);
    let mut writer = Writer::new(Vec::new());
    let mut changed = 0;
    let mut parents: Vec<Vec<u8>> = Vec::new();
    loop {
        let event = reader.read_event().map_err(|e| e.to_string())?;
        let event = match event {
            Event::Start(ref e) | Event::Empty(ref e) => {
                let local = e.local_name();
                let cell_name = local.as_ref() == b"name"
                    && parents.last().is_some_and(|p| p.as_slice() == b"font");
                let font_element = cell_name
                    || matches!(
                        local.as_ref(),
                        b"latin" | b"ea" | b"cs" | b"font" | b"rFont" | b"rFonts" | b"sym"
                    );
                if !font_element {
                    event.into_owned()
                } else {
                    let name = std::str::from_utf8(e.name().as_ref())
                        .map_err(|e| e.to_string())?
                        .to_owned();
                    let mut out = BytesStart::new(name);
                    for attr in e.attributes() {
                        let attr = attr.map_err(|e| e.to_string())?;
                        let key = attr.key.local_name();
                        let font_attr = matches!(
                            key.as_ref(),
                            b"typeface" | b"name" | b"ascii" | b"hAnsi" | b"eastAsia" | b"cs"
                        ) || (key.as_ref() == b"val"
                            && (cell_name || local.as_ref() == b"rFont"));
                        let value = attr
                            .decode_and_unescape_value(reader.decoder())
                            .map_err(|e| e.to_string())?;
                        if let Some(target) =
                            mappings.get(&value.to_lowercase()).filter(|_| font_attr)
                        {
                            let key = std::str::from_utf8(attr.key.as_ref())
                                .map_err(|e| e.to_string())?;
                            out.push_attribute((key, target.as_str()));
                            changed += 1;
                        } else {
                            out.push_attribute(attr);
                        }
                    }
                    if matches!(event, Event::Empty(_)) {
                        Event::Empty(out)
                    } else {
                        Event::Start(out)
                    }
                }
            }
            Event::Eof => break,
            other => other.into_owned(),
        };
        match &event {
            Event::Start(e) => parents.push(e.local_name().as_ref().to_vec()),
            Event::End(_) => {
                parents.pop();
            }
            _ => {}
        }
        writer.write_event(event).map_err(|e| e.to_string())?;
    }
    Ok((writer.into_inner(), changed))
}
fn rewrite(
    source: &Path,
    output: &Path,
    mappings: &BTreeMap<String, String>,
) -> Result<usize, String> {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(source).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if archive
        .file_names()
        .any(|n| n.starts_with("_xmlsignatures/"))
    {
        return Err("font-signed-unsupported".into());
    }
    let mut writer = zip::ZipWriter::new(std::fs::File::create(output).map_err(|e| e.to_string())?);
    let mut count = 0;
    let mut total = 0u64;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_owned();
        if entry.size() > 128 * 1024 * 1024 {
            return Err("font-package-too-large".into());
        }
        total = total
            .checked_add(entry.size())
            .ok_or("font-package-too-large")?;
        if total > 512 * 1024 * 1024 {
            return Err("font-package-too-large".into());
        }
        if name.ends_with(".xml") && ["ppt/", "word/", "xl/"].iter().any(|p| name.starts_with(p)) {
            if entry.size() > 32 * 1024 * 1024 {
                return Err("font-xml-too-large".into());
            }
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).map_err(|e| e.to_string())?;
            let bytes = if name == "ppt/presentation.xml" || name == "word/fontTable.xml" {
                strip_embeddings(
                    &bytes,
                    mappings,
                    name.starts_with("word/"),
                    &mut BTreeSet::new(),
                )?
            } else {
                bytes
            };
            let (bytes, changes) = replace_xml(&bytes, mappings)?;
            count += changes;
            writer
                .start_file(
                    name,
                    zip::write::SimpleFileOptions::default()
                        .compression_method(zip::CompressionMethod::Deflated),
                )
                .map_err(|e| e.to_string())?;
            writer.write_all(&bytes).map_err(|e| e.to_string())?;
        } else {
            writer.raw_copy_file(entry).map_err(|e| e.to_string())?;
        }
    }
    writer.finish().map_err(|e| e.to_string())?;
    if count == 0 {
        return Err("font-no-replacements".into());
    }
    Ok(count)
}
fn saved(state: &AppState) -> Result<(), String> {
    if *state.modified.lock().unwrap() || *state.saves_pending.lock().unwrap() > 0 {
        Err("font-save-first".into())
    } else {
        Ok(())
    }
}
#[tauri::command]
pub async fn replace_document_fonts(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    token: String,
    replacements: BTreeMap<String, String>,
) -> Result<Option<GrantedFile>, String> {
    saved(&state)?;
    let source = current(&state)?;
    kind(&source)?;
    if state.grants.resolve(&token, GrantKind::Open)? != source {
        return Err("font-document-changed".into());
    }
    let available = installed(&state)?;
    let refs = references(&source)?;
    let declared = refs["references"]
        .as_array()
        .ok_or("font-no-replacements")?
        .iter()
        .filter_map(|f| f["family"].as_str())
        .map(str::to_lowercase)
        .collect::<BTreeSet<_>>();
    let mut mappings = BTreeMap::new();
    for (from, to) in replacements {
        if !declared.contains(&from.to_lowercase())
            || !available.contains(&to)
            || from.eq_ignore_ascii_case(&to)
        {
            return Err("font-invalid-replacement".into());
        }
        mappings.insert(from.to_lowercase(), to);
    }
    if mappings.is_empty() {
        return Err("font-no-replacements".into());
    }
    let ext = source
        .extension()
        .and_then(|x| x.to_str())
        .ok_or("font-format-unsupported")?
        .to_string();
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(ext.to_uppercase(), &[&ext])
        .set_file_name(format!("{stem}-fonts.{ext}"));
    let Some(dest) = tauri::async_runtime::spawn_blocking(move || dialog.blocking_save_file())
        .await
        .map_err(|e| e.to_string())?
        .and_then(|f| f.into_path().ok())
    else {
        return Ok(None);
    };
    if dest
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        != Some(ext.to_ascii_lowercase())
    {
        return Err("font-format-mismatch".into());
    }
    if source == dest || std::fs::canonicalize(&dest).ok() == std::fs::canonicalize(&source).ok() {
        return Err("font-copy-required".into());
    }
    saved(&state)?;
    if current(&state)? != source {
        return Err("font-document-changed".into());
    }
    let _claim = crate::new_window::claim_for_save(&state, &dest)?;
    crate::save_target::check_writable_destination(&dest)?;
    let work = tempfile::tempdir().map_err(|e| e.to_string())?;
    let output = work.path().join("replaced.zip");
    let worker_output = output.clone();
    tauri::async_runtime::spawn_blocking(move || rewrite(&source, &worker_output, &mappings))
        .await
        .map_err(|e| e.to_string())??;
    crate::save_target::write_beside_and_rename(&output, &dest)?;
    Ok(Some(state.grants.grant(dest, GrantKind::Open)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replacement_is_simultaneous_and_preserves_text() {
        let map = BTreeMap::from([
            ("missing & co".into(), "Arial".into()),
            ("arial".into(), "Helvetica".into()),
        ]);
        let xml=br#"<root xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:latin typeface="Missing &amp; Co"/><a:latin typeface="Arial"/><a:t>Missing &amp; Co</a:t><a:font typeface="untouched"/></root>"#;
        let (result, n) = replace_xml(xml, &map).unwrap();
        let s = String::from_utf8(result).unwrap();
        assert_eq!(n, 2);
        assert!(s.contains("typeface=\"Arial\""));
        assert!(s.contains("typeface=\"Helvetica\""));
        assert!(s.contains(">Missing &amp; Co<"));
    }
    #[test]
    fn word_and_cell_font_attributes_are_replaced_and_escaped() {
        let map = BTreeMap::from([("old".into(), "A & B".into())]);
        let (result,n)=replace_xml(br#"<root xmlns:w="urn:word"><w:rFonts w:ascii="Old" w:eastAsia="Old"/><font><name val="Old"/></font></root>"#,&map).unwrap();
        assert_eq!(n, 3);
        assert!(String::from_utf8(result).unwrap().contains("A &amp; B"));
    }
    #[test]
    fn zip_copy_preserves_media_source_and_other_attributes() {
        let work = tempfile::tempdir().unwrap();
        let source = work.path().join("source.pptx");
        let output = work.path().join("copy.pptx");
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&source).unwrap());
        let opts = zip::write::SimpleFileOptions::default();
        for part in [
            "ppt/slides/slide1.xml",
            "ppt/slideMasters/slideMaster1.xml",
            "ppt/theme/theme1.xml",
        ] {
            writer.start_file(part, opts).unwrap();
            writer.write_all(br#"<a:root xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:latin typeface="Old"/><a:t>Old</a:t></a:root>"#).unwrap();
        }
        writer.start_file("ppt/media/image1.png", opts).unwrap();
        writer.write_all(&[0, 255, 13, 10, 1, 2, 3]).unwrap();
        writer.finish().unwrap();
        let original = std::fs::read(&source).unwrap();
        let count = rewrite(
            &source,
            &output,
            &BTreeMap::from([("old".into(), "Arial".into())]),
        )
        .unwrap();
        assert_eq!(count, 3);
        assert_eq!(std::fs::read(&source).unwrap(), original);
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&output).unwrap()).unwrap();
        let mut bytes = Vec::new();
        archive
            .by_name("ppt/media/image1.png")
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        assert_eq!(bytes, [0, 255, 13, 10, 1, 2, 3]);
        let mut xml = String::new();
        archive
            .by_name("ppt/slides/slide1.xml")
            .unwrap()
            .read_to_string(&mut xml)
            .unwrap();
        assert!(xml.contains("typeface=\"Arial\""));
        assert!(xml.contains(">Old<"));
        assert!(rewrite(
            &source,
            &work.path().join("no-change.pptx"),
            &BTreeMap::new()
        )
        .is_err());
    }
    #[test]
    fn spreadsheet_name_only_changes_inside_font() {
        let xml=br#"<styleSheet><font><name val="Old"/></font><other><name val="Old"/></other><rFont val="Old"/></styleSheet>"#;
        let (out, n) = replace_xml(xml, &BTreeMap::from([("old".into(), "New".into())])).unwrap();
        assert_eq!(n, 2);
        assert!(String::from_utf8(out)
            .unwrap()
            .contains("<other><name val=\"Old\"/></other>"));
    }
    #[test]
    fn embedded_registration_is_removed_only_for_replaced_font() {
        let xml=br#"<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:embeddedFontLst><p:embeddedFont><p:font typeface="Old"/><p:regular r:id="rId1"/></p:embeddedFont><p:embeddedFont><p:font typeface="Keep"/><p:regular r:id="rId2"/></p:embeddedFont></p:embeddedFontLst></p:presentation>"#;
        let mut found = BTreeSet::new();
        let out = strip_embeddings(
            xml,
            &BTreeMap::from([("old".into(), "Arial".into())]),
            false,
            &mut found,
        )
        .unwrap();
        let out = String::from_utf8(out).unwrap();
        assert_eq!(found, BTreeSet::from(["Old".into(), "Keep".into()]));
        assert!(!out.contains("rId1"));
        assert!(out.contains("rId2"));
        assert!(!out.contains("Arial"));
        let word=br#"<w:fonts xmlns:w="urn:w"><w:font w:name="Old"><w:embedRegular/></w:font><w:font w:name="Keep"><w:embedRegular/></w:font></w:fonts>"#;
        let out = strip_embeddings(
            word,
            &BTreeMap::from([("old".into(), "Arial".into())]),
            true,
            &mut BTreeSet::new(),
        )
        .unwrap();
        let out = String::from_utf8(out).unwrap();
        assert!(!out.contains("Old"));
        assert!(out.contains("Keep"));
    }
}
