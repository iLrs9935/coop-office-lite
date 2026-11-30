// ZIP/XML data stays in this module. Paths in the result identify package parts.
use super::protocol::{Error, Result};
use quick_xml::{events::Event, Reader};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Component, Path};

const XML_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Default, Debug)]
struct Node {
    name: String,
    attributes: BTreeMap<String, String>,
    children: Vec<Node>,
    text: String,
}

impl Node {
    fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|node| node.name == name)
    }
    fn attr(&self, name: &str) -> &str {
        self.attributes.get(name).map(String::as_str).unwrap_or("")
    }
    fn value(&self) -> String {
        let mut text = self.text.clone();
        for child in &self.children {
            match child.name.as_str() {
                "tab" => text.push('\t'),
                "br" | "cr" => text.push('\n'),
                "instrText" | "delText" => {}
                _ => text.push_str(&child.value()),
            }
        }
        text
    }
    fn descendants<'a>(&'a self, name: &str, found: &mut Vec<&'a Node>) {
        if self.name == name {
            found.push(self);
        }
        for child in &self.children {
            child.descendants(name, found);
        }
    }
    fn all(&self, name: &str) -> Vec<&Node> {
        let mut found = Vec::new();
        self.descendants(name, &mut found);
        found
    }
}

fn invalid(message: impl Into<String>) -> Error {
    Error::new("INVALID_DOCUMENT", message)
}

fn parse(bytes: &[u8]) -> Result<Node> {
    let mut reader = Reader::from_reader(bytes);
    let mut stack = vec![Node::default()];
    let mut count = 0;
    loop {
        match reader
            .read_event()
            .map_err(|error| invalid(error.to_string()))?
        {
            Event::Start(tag) | Event::Empty(tag) => {
                count += 1;
                if stack.len() > 128 || count > 500_000 {
                    return Err(invalid("XML is too complex"));
                }
                let name = String::from_utf8_lossy(tag.local_name().as_ref()).into_owned();
                let mut node = Node {
                    name,
                    ..Node::default()
                };
                for attribute in tag.attributes() {
                    let attribute = attribute.map_err(|error| invalid(error.to_string()))?;
                    let key =
                        String::from_utf8_lossy(attribute.key.local_name().as_ref()).into_owned();
                    let value = attribute
                        .decode_and_unescape_value(reader.decoder())
                        .map_err(|error| invalid(error.to_string()))?;
                    let raw_key = String::from_utf8_lossy(attribute.key.as_ref()).into_owned();
                    if key == "id" && raw_key.contains(':') {
                        node.attributes
                            .insert("_relationship_id".into(), value.to_string());
                    }
                    node.attributes.insert(key, value.into_owned());
                }
                // Empty elements consume '/>' immediately before the current position.
                let position = reader.buffer_position() as usize;
                if bytes[..position].ends_with(b"/>") {
                    stack.last_mut().unwrap().children.push(node);
                } else {
                    stack.push(node);
                }
            }
            Event::End(_) => {
                if stack.len() < 2 {
                    return Err(invalid("Unbalanced XML"));
                }
                let node = stack.pop().unwrap();
                stack.last_mut().unwrap().children.push(node);
            }
            Event::Text(text) => {
                let value = text.decode().map_err(|error| invalid(error.to_string()))?;
                stack.last_mut().unwrap().text.push_str(&value);
            }
            Event::CData(text) => {
                let value = text.decode().map_err(|error| invalid(error.to_string()))?;
                stack.last_mut().unwrap().text.push_str(&value);
            }
            Event::GeneralRef(reference) => {
                let name = reference
                    .decode()
                    .map_err(|error| invalid(error.to_string()))?;
                let value = quick_xml::escape::unescape(&format!("&{name};"))
                    .map_err(|error| invalid(error.to_string()))?
                    .into_owned();
                stack.last_mut().unwrap().text.push_str(&value);
            }
            Event::DocType(_) => return Err(invalid("XML document types are unsupported")),
            Event::Eof => break,
            _ => {}
        }
    }
    if stack.len() != 1 || stack[0].children.len() != 1 {
        return Err(invalid("Incomplete XML"));
    }
    Ok(stack.pop().unwrap().children.remove(0))
}

struct Package {
    archive: zip::ZipArchive<std::fs::File>,
}

impl Package {
    fn open(path: &Path) -> Result<Self> {
        let file = std::fs::File::open(path)
            .map_err(|error| Error::new("INPUT_ERROR", error.to_string()))?;
        let archive = zip::ZipArchive::new(file).map_err(|error| invalid(error.to_string()))?;
        Ok(Self { archive })
    }
    fn xml(&mut self, part: &str) -> Result<Node> {
        let file = self
            .archive
            .by_name(part)
            .map_err(|error| invalid(format!("{part}: {error}")))?;
        if file.size() > XML_LIMIT {
            return Err(invalid(format!("{part} exceeds XML size limit")));
        }
        let mut bytes = Vec::new();
        file.take(XML_LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > XML_LIMIT {
            return Err(invalid("XML exceeds size limit"));
        }
        parse(&bytes)
    }
    fn has(&self, part: &str) -> bool {
        self.archive.index_for_name(part).is_some()
    }
    fn relationships(&mut self, part: &str) -> Result<BTreeMap<String, String>> {
        let file = Path::new(part).file_name().unwrap().to_string_lossy();
        let folder = Path::new(part).parent().unwrap();
        let rels = folder.join("_rels").join(format!("{file}.rels"));
        let rels = rels.to_string_lossy().replace('\\', "/");
        let tree = self.xml(&rels)?;
        let mut result = BTreeMap::new();
        for relation in tree.all("Relationship") {
            if relation.attr("TargetMode") == "External" {
                continue;
            }
            let target = relation.attr("Target");
            let mut path = Vec::new();
            let base = if target.starts_with('/') {
                Path::new("").join(target.trim_start_matches('/'))
            } else {
                folder.join(target)
            };
            for component in base.components() {
                match component {
                    Component::Normal(name) => path.push(name.to_string_lossy().into_owned()),
                    Component::ParentDir => {
                        if path.pop().is_none() {
                            return Err(invalid("Relationship leaves package"));
                        }
                    }
                    Component::CurDir => {}
                    _ => return Err(invalid("Invalid relationship path")),
                }
            }
            result.insert(relation.attr("Id").into(), path.join("/"));
        }
        Ok(result)
    }
    fn properties(&mut self) -> Result<Value> {
        let mut properties = BTreeMap::new();
        for part in ["docProps/core.xml", "docProps/app.xml"] {
            if !self.has(part) {
                continue;
            }
            for field in self.xml(part)?.children {
                if field.children.is_empty() {
                    properties.insert(field.name, field.text);
                }
            }
        }
        Ok(json!(properties))
    }
}

fn paragraph(node: &Node, part: &str, index: usize, styles: &BTreeMap<String, Node>) -> Value {
    let props = node.child("pPr");
    let style = props
        .and_then(|props| props.child("pStyle"))
        .map(|style| style.attr("val"))
        .unwrap_or("");
    let mut outline = props
        .and_then(|props| props.child("outlineLvl"))
        .and_then(|level| level.attr("val").parse::<u32>().ok());
    let mut current = style;
    let mut visited = BTreeSet::new();
    while outline.is_none() && visited.insert(current) {
        let Some(definition) = styles.get(current) else {
            break;
        };
        outline = definition
            .child("pPr")
            .and_then(|props| props.child("outlineLvl"))
            .and_then(|level| level.attr("val").parse::<u32>().ok());
        current = definition
            .child("basedOn")
            .map(|node| node.attr("val"))
            .unwrap_or("");
    }
    json!({
        "type": if outline.is_some_and(|level| level < 9) { "heading" } else { "paragraph" },
        "text": paragraph_text(node), "style": style, "heading_level": outline.filter(|level| *level < 9).map(|level| level + 1),
        "location": {"part": part, "paragraph": index}
    })
}

fn paragraph_text(node: &Node) -> String {
    let mut text = String::new();
    for child in &node.children {
        if child.name == "t" {
            text.push_str(&child.value());
        } else if child.name == "tab" {
            text.push('\t');
        } else if child.name == "br" || child.name == "cr" {
            text.push('\n');
        } else if child.name != "del" && child.name != "instrText" && child.name != "pPr" {
            text.push_str(&paragraph_text(child));
        }
    }
    text
}

pub fn xml_text(fragment: &str) -> Result<String> {
    let root = parse(fragment.as_bytes())?;
    Ok(root
        .all("p")
        .iter()
        .map(|paragraph| paragraph_text(paragraph))
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

pub fn extract(path: &Path, kind: &str) -> Result<Value> {
    let mut package = Package::open(path)?;
    let properties = package.properties()?;
    let mut result = match kind {
        "document" => word(&mut package)?,
        "spreadsheet" => spreadsheet(&mut package)?,
        "presentation" => presentation(&mut package)?,
        _ => {
            return Err(Error::new(
                "UNSUPPORTED_FORMAT",
                "Structure extraction requires an Office document",
            ))
        }
    };
    result["properties"] = properties;
    result["fonts"] = fonts(&mut package)?;
    result["coverage"] = json!({
        "scope": "main_content_and_declared_fonts",
        "tracked_changes": "current_text",
        "positions": "package_parts_and_structure_indices",
        "warnings": ["Page coordinates require layout. Embedded objects, comments and note bodies are outside MVP extraction."]
    });
    Ok(result)
}

fn word(package: &mut Package) -> Result<Value> {
    let mut styles = BTreeMap::new();
    if package.has("word/styles.xml") {
        for style in package.xml("word/styles.xml")?.children {
            if style.name == "style" {
                styles.insert(style.attr("styleId").to_owned(), style);
            }
        }
    }
    let root = package.xml("word/document.xml")?;
    let body = root
        .child("body")
        .ok_or_else(|| invalid("Word document has no body"))?;
    let mut blocks = Vec::new();
    let mut paragraph_index = 0;
    let mut table_index = 0;
    fn append(
        node: &Node,
        blocks: &mut Vec<Value>,
        paragraph_index: &mut usize,
        table_index: &mut usize,
        styles: &BTreeMap<String, Node>,
    ) {
        for child in &node.children {
            match child.name.as_str() {
                "p" => {
                    *paragraph_index += 1;
                    blocks.push(paragraph(
                        child,
                        "word/document.xml",
                        *paragraph_index,
                        styles,
                    ));
                }
                "tbl" => {
                    *table_index += 1;
                    let rows = child.children.iter().filter(|row| row.name == "tr").enumerate().map(|(row_index,row)| {
                        let cells = row.children.iter().filter(|cell| cell.name == "tc").enumerate().map(|(cell_index,cell)| {
                            let text = cell.all("p").iter().map(|p| paragraph_text(p)).collect::<Vec<_>>().join("\n");
                            json!({"text":text,"column":cell_index+1,"grid_span":cell.child("tcPr").and_then(|p|p.child("gridSpan")).map(|v|v.attr("val"))})
                        }).collect::<Vec<_>>();
                        json!({"row":row_index+1,"cells":cells})
                    }).collect::<Vec<_>>();
                    blocks.push(json!({"type":"table","location":{"part":"word/document.xml","table":*table_index},"rows":rows}));
                }
                "sdt" | "sdtContent" => append(child, blocks, paragraph_index, table_index, styles),
                _ => {}
            }
        }
    }
    append(
        body,
        &mut blocks,
        &mut paragraph_index,
        &mut table_index,
        &styles,
    );
    let text = blocks
        .iter()
        .map(|block| {
            if block["type"] == "table" {
                block["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|row| {
                        row["cells"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|cell| cell["text"].as_str().unwrap_or(""))
                            .collect::<Vec<_>>()
                            .join("\t")
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            } else {
                block["text"].as_str().unwrap_or("").to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    Ok(json!({"text":text,"blocks":blocks}))
}

fn spreadsheet(package: &mut Package) -> Result<Value> {
    let shared = if package.has("xl/sharedStrings.xml") {
        package
            .xml("xl/sharedStrings.xml")?
            .all("si")
            .iter()
            .map(|item| item.all("t").iter().map(|t| t.value()).collect::<String>())
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };
    let workbook = package.xml("xl/workbook.xml")?;
    let rels = package.relationships("xl/workbook.xml")?;
    let mut sheets = Vec::new();
    let mut text = Vec::new();
    for sheet in workbook.all("sheet") {
        let part = rels
            .get(sheet.attr("_relationship_id"))
            .ok_or_else(|| invalid("Worksheet relationship is missing"))?;
        let tree = package.xml(part)?;
        let mut cells = Vec::new();
        for cell in tree.all("c") {
            let raw = cell.child("v").map(|v| v.value());
            let value = match cell.attr("t") {
                "s" => {
                    let index = raw
                        .as_deref()
                        .unwrap_or("")
                        .parse::<usize>()
                        .map_err(|_| invalid("Invalid shared string index"))?;
                    Value::String(
                        shared
                            .get(index)
                            .ok_or_else(|| invalid("Missing shared string"))?
                            .clone(),
                    )
                }
                "inlineStr" => Value::String(
                    cell.child("is")
                        .map(|s| s.all("t").iter().map(|t| t.value()).collect::<String>())
                        .unwrap_or_default(),
                ),
                "b" => json!(raw.as_deref() == Some("1")),
                "str" | "e" | "d" => json!(raw),
                _ => raw
                    .as_deref()
                    .and_then(|v| v.parse::<serde_json::Number>().ok())
                    .map(Value::Number)
                    .unwrap_or_else(|| json!(raw)),
            };
            let formula = cell.child("f");
            text.push(format!(
                "{}!{}\t{}",
                sheet.attr("name"),
                cell.attr("r"),
                value
            ));
            cells.push(json!({
                "address":cell.attr("r"),"value":value,
                "formula":formula.map(|f|f.value()),"formula_type":formula.map(|f|f.attr("t")),
                "shared_formula_index":formula.map(|f|f.attr("si")),
                "style_index":cell.attr("s"),"data_type":cell.attr("t"),
                "location":{"part":part,"sheet":sheet.attr("name"),"cell":cell.attr("r")}
            }));
        }
        sheets.push(json!({"name":sheet.attr("name"),"state":sheet.attr("state"),"part":part,"cells":cells}));
    }
    Ok(
        json!({"text":text.join("\n"),"sheets":sheets,"formula_values":"cached_values_no_recalculation","dates":"stored_values_with_style_index"}),
    )
}

fn presentation(package: &mut Package) -> Result<Value> {
    let presentation = package.xml("ppt/presentation.xml")?;
    let relationships = package.relationships("ppt/presentation.xml")?;
    let mut slides = Vec::new();
    let mut text = Vec::new();
    for (index, slide) in presentation.all("sldId").iter().enumerate() {
        let part = relationships
            .get(slide.attr("_relationship_id"))
            .ok_or_else(|| invalid("Slide relationship is missing"))?;
        let root = package.xml(part)?;
        let paragraphs = root.all("p").iter().enumerate().map(|(paragraph_index,p)| {
            json!({"text":paragraph_text(p),"location":{"part":part,"slide":index+1,"paragraph":paragraph_index+1}})
        }).collect::<Vec<_>>();
        let contents = paragraphs
            .iter()
            .map(|p| p["text"].as_str().unwrap_or(""))
            .collect::<Vec<_>>()
            .join("\n");
        text.push(contents.clone());
        slides.push(json!({"slide":index+1,"part":part,"text":contents,"paragraphs":paragraphs}));
    }
    Ok(json!({"text":text.join("\n"),"slides":slides}))
}

fn fonts(package: &mut Package) -> Result<Value> {
    let names = package
        .archive
        .file_names()
        .filter(|name| {
            name.ends_with(".xml")
                && (name.starts_with("word/")
                    || name.starts_with("xl/")
                    || name.starts_with("ppt/"))
        })
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let mut references: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut unresolved = BTreeSet::new();
    let mut theme: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    for part in &names {
        if !part.contains("/theme/") {
            continue;
        }
        let root = package.xml(part)?;
        for (family, prefix) in [("majorFont", "major"), ("minorFont", "minor")] {
            for font in root.all(family) {
                for (script, code) in [("latin", "latin"), ("ea", "eastAsia"), ("cs", "cs")] {
                    if let Some(value) = font
                        .child(script)
                        .map(|v| v.attr("typeface"))
                        .filter(|s| !s.is_empty())
                    {
                        theme
                            .entry(format!("{prefix}:{code}"))
                            .or_default()
                            .insert(value.to_owned());
                    }
                }
            }
        }
    }
    // Resolve only unambiguous values. Slides can have different master themes.
    let theme = theme
        .into_iter()
        .filter_map(|(key, values)| {
            if values.len() == 1 {
                Some((key, values.into_iter().next().unwrap()))
            } else {
                None
            }
        })
        .collect::<BTreeMap<_, _>>();
    for part in &names {
        if part.contains("/theme/") || part.ends_with("fontTable.xml") {
            continue;
        }
        let root = package.xml(part)?;
        fn visit(
            node: &Node,
            part: &str,
            theme: &BTreeMap<String, String>,
            refs: &mut BTreeMap<String, BTreeSet<String>>,
            unresolved: &mut BTreeSet<String>,
        ) {
            for (key, value) in &node.attributes {
                let explicit = key == "typeface"
                    || (node.name == "rFonts"
                        && ["ascii", "hAnsi", "eastAsia", "cs"].contains(&key.as_str()))
                    || (node.name == "rFont" && key == "val");
                if explicit && !value.is_empty() {
                    if value.starts_with('+') {
                        let lookup = value
                            .replace("+mj-", "major:")
                            .replace("+mn-", "minor:")
                            .replace(":lt", ":latin")
                            .replace(":ea", ":eastAsia");
                        if let Some(font) = theme.get(&lookup) {
                            refs.entry(font.clone()).or_default().insert(part.into());
                        } else {
                            unresolved.insert(value.clone());
                        }
                    } else {
                        refs.entry(value.clone()).or_default().insert(part.into());
                    }
                }
                if node.name == "rFonts" && key.to_ascii_lowercase().ends_with("theme") {
                    let family = if value.starts_with("major") {
                        "major"
                    } else {
                        "minor"
                    };
                    let script = if key == "eastAsiaTheme" {
                        "eastAsia"
                    } else if key == "cstheme" || key == "csTheme" {
                        "cs"
                    } else {
                        "latin"
                    };
                    if let Some(font) = theme.get(&format!("{family}:{script}")) {
                        refs.entry(font.clone()).or_default().insert(part.into());
                    } else {
                        unresolved.insert(value.clone());
                    }
                }
            }
            if node.name == "font" {
                if let Some(name) = node
                    .child("name")
                    .map(|n| n.attr("val"))
                    .filter(|v| !v.is_empty())
                {
                    refs.entry(name.into()).or_default().insert(part.into());
                }
            }
            for child in &node.children {
                visit(child, part, theme, refs, unresolved);
            }
        }
        visit(&root, part, &theme, &mut references, &mut unresolved);
    }
    Ok(
        json!({"references":references.into_iter().map(|(family,parts)|json!({"family":family,"parts":parts})).collect::<Vec<_>>(),
        "unresolved_theme_references":unresolved,"scope":"declared_content_and_style_references",
        "actual_substitutions":Value::Null,"glyph_coverage":Value::Null}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn entities_tabs_and_runs_keep_text_order() {
        let xml = br#"<w:p xmlns:w="w"><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>C</w:t><w:br/><w:t>&#x4F60;</w:t></w:r></w:p>"#;
        assert_eq!(paragraph_text(&parse(xml).unwrap()), "A & B\tC\n你");
    }
}
