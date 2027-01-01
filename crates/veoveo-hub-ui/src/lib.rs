//! UI for Apps on the Hub: what looks and behaves the same in every App, so that no server keeps its
//! own copy. An App's view is one document in a sandboxed frame that loads nothing from elsewhere, so
//! each piece is text a server puts into that document when it starts. It depends on nothing and
//! names no server: a server says what is specific to it in an adapter of its own.

/// The MCP Apps bridge and the host's theme, for any App.
pub const APP_SCRIPT: &str = include_str!("../assets/app.js");

const GALLERY_STYLE: &str = include_str!("../assets/gallery.css");
const GALLERY_MARKUP: &str = include_str!("../assets/gallery.html");
const GALLERY_SCRIPT: &str = include_str!("../assets/gallery.js");

/// The document of a gallery App called `title`, whose `adapter` is a script that calls
/// `veoveoGallery` with what is specific to its server.
///
/// # Panics
///
/// When `adapter` holds `</script`, which would end its element. An adapter is a server's own
/// constant, so this fails at the server's first test.
pub fn gallery(title: &str, adapter: &str) -> String {
    assert!(
        !adapter.to_ascii_lowercase().contains("</script"),
        "an adapter may not end its own script element"
    );
    let title = escaped(title);
    format!(
        "<!doctype html>\n<html lang=\"en\" data-theme=\"light\">\n<head>\n<meta charset=\"utf-8\">\n\
         <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\
         <meta name=\"color-scheme\" content=\"light dark\">\n<title>{title}</title>\n\
         <style>\n{GALLERY_STYLE}</style>\n</head>\n<body>\n{GALLERY_MARKUP}<script>\n{APP_SCRIPT}\n{GALLERY_SCRIPT}\n{adapter}\n</script>\n</body>\n</html>\n"
    )
}

/// Writes a gallery's document to a file in the system's temporary folder and answers its path, for
/// a server to load at startup as it would any App's document.
pub fn gallery_file(title: &str, adapter: &str) -> std::io::Result<std::path::PathBuf> {
    let name: String = title
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase();
    let path = std::env::temp_dir().join(format!("veoveo-app-{}-{name}.html", std::process::id()));
    std::fs::write(&path, gallery(title, adapter))?;
    Ok(path)
}

fn escaped(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    const ADAPTER: &str = "veoveoGallery((ui) => ({ title: \"T\" }));";

    #[test]
    fn a_file_holds_the_document() {
        let path = gallery_file("Some Title!", ADAPTER).unwrap();
        assert!(path.to_string_lossy().contains("sometitle.html"));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            gallery("Some Title!", ADAPTER)
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_title_is_text() {
        let page = gallery("A <b> & \"c\"", ADAPTER);
        assert!(page.contains("<title>A &lt;b&gt; &amp; &quot;c&quot;</title>"));
    }

    #[test]
    fn the_adapter_comes_after_what_it_calls() {
        let page = gallery("T", ADAPTER);
        let bridge = page.find("const veoveoApp =").unwrap();
        let library = page.find("const veoveoGallery =").unwrap();
        let adapter = page.find(ADAPTER).unwrap();
        assert!(bridge < library && library < adapter);
    }

    #[test]
    #[should_panic(expected = "may not end its own script element")]
    fn an_adapter_cannot_end_its_element() {
        gallery("T", "const x = \"</SCRIPT>\";");
    }

    #[test]
    fn the_page_loads_nothing_from_elsewhere() {
        let page = gallery("T", ADAPTER);
        for needle in [
            "src=\"", "href=\"", "http://", "https://", "@import", "url(",
        ] {
            assert!(!page.contains(needle), "{needle}");
        }
    }

    #[test]
    fn every_id_the_script_asks_for_is_in_the_markup() {
        let mut rest = GALLERY_SCRIPT;
        while let Some(start) = rest.find("$(\"") {
            rest = &rest[start + 3..];
            let id = &rest[..rest.find('"').unwrap()];
            assert!(
                GALLERY_MARKUP.contains(&format!("id=\"{id}\"")),
                "the script asks for #{id}"
            );
        }
    }

    #[test]
    fn a_cover_never_waits_inside_its_turn() {
        // A turn that awaited the pictures it asks for would hold the places they need, and six
        // such requests would stop every picture on the page.
        let start = GALLERY_SCRIPT.find("const askCover").unwrap();
        let end = start + GALLERY_SCRIPT[start..].find("const card =").unwrap();
        let turn = &GALLERY_SCRIPT[start..end];
        assert!(turn.contains("showCover(thumb"));
        assert!(!turn.contains("await showCover"));
    }

    #[test]
    fn changed_cursor_restarts_paging_and_reconciliation_without_appending() {
        let start = GALLERY_SCRIPT.find("const restartListing =").unwrap();
        let end = GALLERY_SCRIPT.find("const go = (target)").unwrap();
        let script = [
            r#"
            const assert = require("node:assert/strict");
            const document = {hidden:false}, $ = () => ({}), noop = () => {};
            const nextWatcher = {unobserve:noop}, recheckTimer = null, recheckDelay = null;
            let loads = 0, paging = false, pageCount = 2, cursor = "old", resets = 0;
            let items = ["withdrawn"], shown = [...items], trail, emptyText, selected;
            const skeleton = noop, showNote = noop, showProblem = (message) => assert.equal(message, "");
            const dismiss = () => resets++, revalidatePictures = noop, rememberPictures = noop;
            const drawCrumbs = noop, drawChips = noop, draw = noop, scheduleRecheck = noop;
            const calls = [];
            const listPage = async (after) => {
              calls.push(after);
              if (after) return {restart:true};
              return {items:[{key:"current"}], nextCursor: calls.length === 3 ? "stale" : null};
            };
            "#,
            &GALLERY_SCRIPT[start..end],
            r#"
            (async () => {
              await load(false);
              assert.deepEqual(calls, ["old",null]);
              assert.deepEqual(items, [{key:"current"}]);
              pageCount = 2;
              await recheckListing(100);
              assert.deepEqual(calls, ["old",null,null,"stale",null]);
              assert.equal(resets, 2);
              assert.deepEqual(items, [{key:"current"}]);
              const visited = new Set();
              assert.equal(continuation({items:[],nextCursor:""}, visited), "");
              assert.equal(continuation({nextCursor:"opaque"}, visited), "opaque");
              assert.throws(() => continuation({nextCursor:""}, visited), /repeated cursor/);
              assert.throws(() => continuation({nextCursor:12}, visited), /invalid/);
              assert.equal(continuation({nextCursor:null}, visited), null);
              assert.equal(continuation({}, visited), null);
            })().catch(error => { console.error(error); process.exitCode = 1; });
            "#,
        ]
        .concat();
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn navigation_supersedes_a_pending_preview_without_writing_history() {
        let start = GALLERY_SCRIPT.find("const leave =").unwrap();
        let end = GALLERY_SCRIPT.find("const previewReason =").unwrap();
        let dismiss = GALLERY_SCRIPT.find("const dismiss =").unwrap();
        let step = GALLERY_SCRIPT.find("const step =").unwrap();
        let script = [
            r#"
            const assert = require("node:assert/strict");
            let loads = 1, items = [1], shown = [1], cursor = "next", at, filter, pending;
            const ui = {}, noop = () => {}, $ = () => ({}), nextWatcher = {unobserve:noop};
            const cardsByKey = new Map();
            const recheckTimer = null, typing = null, revalidatePictures = noop, locationNotice = noop;
            const events = [], look = item => events.push(item.key), load = () => events.push(at);
            const updateLocation = () => events.push("history");
            const config = {location:{key: key => key, resolve: () => new Promise(r => pending = r)}};
            "#,
            &GALLERY_SCRIPT[start..end],
            &GALLERY_SCRIPT[dismiss..step],
            r#"
            (async () => {
              for (const navigate of [() => ui.go("new"), ui.leave]) {
                const old = restoreLocation("old");
                navigate();
                pending({key:"old"});
                await old;
              }
              assert.equal(cursor, null);
              assert.deepEqual(shown, []);
              assert.deepEqual(events, ["new"]);
              shown = [{key:"fresh"}];
              cardsByKey.set("fresh", {});
              assert.ok(ui.showsPreview("fresh"));
              assert.ok(!ui.showsPreview("other"));
              const refused = restoreLocation("fresh");
              pending(null);
              await refused;
              assert.deepEqual(events, ["new"]);
              const fresh = restoreLocation("fresh");
              pending({key:"fresh"});
              await fresh;
              assert.deepEqual(events, ["new","fresh"]);
            })().catch(error => {console.error(error);process.exitCode=1;});
            "#,
        ]
        .concat();
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn recheck_requires_current_preview_access_and_clears_failed_listings() {
        let start = GALLERY_SCRIPT.find("let recheckTimer =").unwrap();
        let end = GALLERY_SCRIPT.find("const go = (target)").unwrap();
        let script = [
            r#"
            const assert = require("node:assert/strict");
            const document = {hidden:false}, more = {value:"filter"}, $ = () => more, noop = () => {};
            let loads = 1, locationTurn = 0, selected = {key:"saved"}, result = selected;
            let items = [{key:"old"}], trail = ["old"], cursor = "next", pageCount = 1, paging = false;
            let retry, clears = 0, reads = 0, timer, emptyText, returnFocus, shown, typing;
            const cardsByKey = new Map(), modes = {value:"layers"}, at = {}, skeleton = noop;
            const calls = [];
            const setTimeout = (fn, ms) => timer = {fn, ms};
            const clearTimeout = id => { if (timer === id) timer = undefined; };
            const nextWatcher = {unobserve:noop}, drawChips = noop, drawCrumbs = noop, draw = noop;
            const config = {
              recheckAfter:60, remoteSearch:true,
              list: async args => {
                calls.push(args);
                if (calls.length < 3) throw Error("refused");
                return {items:[{key:"new"}], recheckAfter:10};
              },
              location:{encode:item=>item, resolve:async()=>{reads++;return result;}},
            };
            const showProblem = (_, action) => retry = action, showNote = noop, locationNotice = noop;
            const opened = [], look = item => opened.push(item.key);
            const dismiss = () => selected = null, revalidatePictures = () => clears++;
            "#,
            &GALLERY_SCRIPT[start..end],
            r#"
            (async()=>{
              const none = new Map();
              await verifyPreview(new Map([["saved",result]]),1);
              assert.equal(reads,0);
              assert.deepEqual(opened,["saved"],"listing alone cannot authorize the picture");
              await verifyPreview(none,1);
              assert.equal(reads,1);
              assert.deepEqual(opened,["saved","saved"]);
              assert.equal(selected.key,"saved");
              result = {key:"wrong"};
              const late = verifyPreview(none,1);
              locationTurn++; selected = {key:"new"};
              await late;
              assert.equal(selected.key,"new");
              assert.equal(opened.length,2);
              await verifyPreview(none,1);
              assert.equal(selected,null);
              selected = {key:"old"};
              await recheckListing(10);
              assert.equal(selected,null);
              assert.equal(clears,1);
              assert.equal(cursor,null);
              assert.deepEqual(items,[]);
              assert.deepEqual(trail,[]);
              assert.equal(more.hidden,true);
              assert.equal(typeof retry,"function");
              assert.equal(timer?.ms,60,"a failed recheck stopped discovery");
              document.hidden = true;
              await timer.fn();
              assert.equal(calls.length,1);
              document.hidden = false;
              await timer.fn();
              assert.equal(calls.length,2);
              assert.deepEqual(items,[]);
              assert.equal(timer.ms,60);
              await timer.fn();
              assert.deepEqual(calls[2],{at,cursor:null,search:"filter",mode:"layers"});
              assert.deepEqual(items,[{key:"new"}]);
              assert.equal(selected,null);
              assert.equal(retry,undefined);
              assert.equal(timer.ms,10);
              const previous = clears;
              selected = items[0];
              await timer.fn();
              assert.equal(clears,previous+1,"unchanged keys still need a new picture check");
              assert.equal(opened.at(-1),"new");
              let finish;
              config.list = () => new Promise(resolve=>finish=resolve);
              const pending = timer.fn();
              leave();
              finish({items:[{key:"stale"}]});
              await pending;
              assert.deepEqual(items,[]);
              assert.equal(timer,undefined);
              config.list = async () => { throw Error("refused"); };
              await load(true);
              assert.equal(timer.ms,60);
              delete config.recheckAfter;
              await retry();
              assert.equal(timer,undefined);
            })().catch(error=>{console.error(error);process.exitCode=1;});
            "#,
        ]
        .concat();
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn a_reused_card_cannot_keep_a_refused_picture() {
        let start = GALLERY_SCRIPT.find("const fillPicture =").unwrap();
        let end = GALLERY_SCRIPT.find("const showCover =").unwrap();
        let script = [
            r#"
            const assert = require("node:assert/strict");
            const pictures = new Map(), PICTURE_RETRIES = [], always = () => true;
            const place = () => assert.fail("a stale answer was painted or unchanged picture replaced");
            let pictureVersion = 0, finish;
            const smallPicture = async item => {
              if (item.key === "delayed") return new Promise(r=>finish=r);
              return item.key === "other" ? {url:"previous",status:"ready"} : {status:"error"};
            };
            const card = () => {
              const classes = new Set(["has-picture"]);
              const node = {
                classList:{contains:x=>classes.has(x),add:x=>classes.add(x),remove:x=>classes.delete(x)},
                isConnected:true, dataset:{}, querySelector:()=>node.image,
                image:{src:"previous",remove:()=>delete node.image},
              };
              return node;
            };
            "#,
            &GALLERY_SCRIPT[start..end],
            r#"
            (async()=>{
              const denied = card(), other = card(), delayed = card();
              const check = (node,key) => fillPicture(node,{key},always,always,always);
              const late = check(delayed,"delayed");
              pictureVersion++;
              await check(denied,"refused");
              await check(other,"other");
              assert.equal(denied.image,undefined);
              assert.equal(denied.classList.contains("has-picture"),false);
              assert.equal(denied.dataset.preview,"error");
              assert.equal(other.image.src,"previous");
              assert.equal(other.dataset.preview,"ready");
              finish({url:"withdrawn"});
              await late;
            })().catch(error=>{console.error(error);process.exitCode=1;});
            "#,
        ]
        .concat();
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn opening_a_picture_checks_access_independently_of_the_card() {
        let cache = GALLERY_SCRIPT.find("const pictures =").unwrap();
        let gathering = GALLERY_SCRIPT.find("const gathering =").unwrap();
        let look = GALLERY_SCRIPT.find("const look =").unwrap();
        let location = GALLERY_SCRIPT.find("const restoreLocation =").unwrap();
        let script = [
            r#"
            const assert = require("node:assert/strict"), noop = () => {};
            let selected, returnFocus, related, lookTurn = 0, locationTurn = 0, reads = 0, resolve;
            const cardsByKey = new Map(), icon = noop, drawFields = noop, updateSteps = noop;
            const stageNotice = noop, showDrawing = noop, locationNotice = noop, updateLocation = noop;
            const image = {hidden:true,removeAttribute(){delete this.src;}};
            const modal = {open:false,showModal(){this.open=true;},close(){this.open=false;}};
            const $ = id => id === "stage-image" ? image : id === "look" ? modal : {};
            const showStagePicture = url => {image.src=url;image.hidden=false;};
            const veoveoGalleryPictureQueue = () => async (run,needed) => needed() ? run() : null;
            const item = {key:"same"}, positive = {mediaType:"image/jpeg",data:"first"};
            const config = {thumbnail:async (request,size) => {
              assert.equal(size,"large");
              reads++;
              if (reads===2) return new Promise(finish => resolve=finish);
              if (reads===3) throw Error("refused");
              return {...positive,data:"visible"+reads};
            }};
            "#,
            &GALLERY_SCRIPT[cache..gathering],
            &GALLERY_SCRIPT[look..location],
            r#"
            (async()=>{
              await look(item);
              assert.match(image.src,/visible1$/);
              dismiss(false);
              assert.equal(image.src,undefined);
              const late=look(item);
              assert.equal(reads,2,"reopening reused old bytes");
              dismiss(false);
              await look(item);
              assert.equal(reads,3);
              assert.equal(image.hidden,true);
              assert.equal(image.src,undefined);
              assert.equal(selected,item);
              resolve(positive);
              await late;
              assert.equal(image.hidden,true);
              await look(item);
              assert.match(image.src,/visible4$/);
            })().catch(error=>{console.error(error);process.exitCode=1;});
            "#,
        ]
        .concat();
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn ready_viewport_cards_and_selection_have_capacity_while_cold_draws_wait() {
        let script = [
            GALLERY_SCRIPT,
            r#"
            const assert = require("node:assert/strict");
            const schedule = veoveoGalleryPictureQueue();
            const started = [];
            const release = new Map();
            const submit = (name, lane, visible = false, needed = true) => {
              void schedule(() => new Promise((done) => {
                started.push(name);
                release.set(name, done);
              }), () => needed, lane, () => visible);
            };
            for (let i = 0; i < 6; i++) submit("draw-" + i, "draw");
            submit("first", "ready");
            submit("second", "ready");
            submit("selected", "selected");
            submit("viewport", "ready", true);
            submit("nearby", "ready");
            submit("gone", "ready", true, false);
            assert.deepEqual(started, ["draw-0", "draw-1", "draw-2", "first", "second", "selected"]);
            release.get("first")();
            setImmediate(() => {
              assert.equal(started.at(-1), "viewport");
              assert.equal(started.includes("gone"), false);
            });
            "#,
        ]
        .join("\n");
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
    }

    #[test]
    fn the_scripts_parse() {
        let folder = tempfile_dir();
        let path = folder.join("page.js");
        std::fs::write(
            &path,
            format!("{APP_SCRIPT}\n{GALLERY_SCRIPT}\n{ADAPTER}\n"),
        )
        .unwrap();
        let checked = Command::new("node")
            .arg("--check")
            .arg(&path)
            .output()
            .expect("node, as the dev image provides it");
        std::fs::remove_dir_all(&folder).unwrap();
        assert!(
            checked.status.success(),
            "{}",
            String::from_utf8_lossy(&checked.stderr)
        );
    }

    #[test]
    fn the_bridge_retains_tool_input_and_sends_negotiated_location_changes() {
        let script = format!(
            r#"
            let receive;
            let sent = [];
            let parent = {{ postMessage: (message) => sent.push(message) }};
            globalThis.window = {{ parent, addEventListener: (_, callback) => {{ receive = callback; }} }};
            globalThis.document = {{ body: {{}} }};
            globalThis.ResizeObserver = class {{ observe() {{}} }};
            const deliver = (message) => receive({{ source: parent, data: {{ jsonrpc: "2.0", ...message }} }});
            {APP_SCRIPT}
            (async () => {{
              deliver({{ method: "ui/notifications/tool-input", params: {{ arguments: {{ previewPath: "root/a.usda" }} }} }});
              const restored = [];
              veoveoApp.onToolInput((args) => restored.push(args));
              const ready = veoveoApp.connect("Gallery");
              deliver({{ id: sent[0].id, result: {{ hostCapabilities: {{ experimental: {{ "ai.veoveo/app-location": {{}} }} }} }} }});
              await ready;
              if (!veoveoApp.appLocation()) throw Error("the host capability was lost");
              const changed = veoveoApp.changeLocation("replace", {{ previewPath: "root/b.usda" }});
              const change = sent.at(-1);
              deliver({{ id: change.id, result: {{}} }});
              await changed;
              deliver({{ method: "ui/notifications/tool-input", params: {{ arguments: {{}} }} }});
              console.log(JSON.stringify([restored, change.method, change.params]));
            }})().catch((error) => {{ console.error(error); process.exitCode = 1; }});
            "#
        );
        let ran = Command::new("node").arg("-e").arg(script).output().unwrap();
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&ran.stdout).trim(),
            r#"[[{"previewPath":"root/a.usda"},{}],"ai.veoveo/app-location",{"action":"replace","arguments":{"previewPath":"root/b.usda"}}]"#
        );
    }

    #[test]
    fn a_record_is_shown_as_it_is_under_its_own_names() {
        let script = format!(
            "{GALLERY_SCRIPT}\nconsole.log(JSON.stringify(veoveoFieldRows({{
                size: 7, name: \"a b\", none: null, empty: \"\", labels: [], tags: [\"x\"],
                provenance: {{ actingServer: \"usd\", task: null }}, metadata: {{ time: 0, on: false }}
            }})));"
        );
        let ran = Command::new("node")
            .arg("-e")
            .arg(script)
            .output()
            .expect("node");
        assert!(
            ran.status.success(),
            "{}",
            String::from_utf8_lossy(&ran.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&ran.stdout).trim(),
            r#"[["size","7"],["name","a b"],["tags","[\"x\"]"],["provenance.actingServer","usd"],["metadata.time","0"],["metadata.on","false"]]"#
        );
    }

    fn tempfile_dir() -> std::path::PathBuf {
        let folder = std::env::temp_dir().join(format!("veoveo-hub-ui-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }
}
