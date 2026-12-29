#![windows_subsystem = "windows"]

mod body;
mod chrome;
mod document;
mod inline;
mod outline;
mod reader;
mod labels {
    include!(concat!(env!("OUT_DIR"), "/labels.rs"));
}

use body::Page;
use chrome::{Action, stroke};
use document::Document;
use gpui::{
    App, Bounds, Context, ExternalPaths, FocusHandle, FontFallbacks, KeyDownEvent, ListOffset,
    MouseButton, PathPromptOptions, Pixels, PromptLevel, TitlebarOptions, Window, WindowBounds,
    WindowOptions, div, font, prelude::*, px, rgb, size,
};
use std::{borrow::Cow, path::PathBuf};

struct Reader {
    pages: Vec<Page>,
    active: usize,
    next_blank: usize,
    focus: FocusHandle,
    show_tabs: bool,
    show_outline: bool,
    outline_width: Pixels,
    floating: bool,
    resizing: bool,
    drag_scroll: Option<(Pixels, Pixels)>,
    menu: bool,
    stats: bool,
    metric: usize,
}

impl Reader {
    fn new(paths: Vec<PathBuf>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let focus = cx.focus_handle().tab_stop(true);
        window.focus(&focus, cx);
        let mut reader = Self {
            pages: vec![Page::new(Document::blank(1))],
            active: 0,
            next_blank: 2,
            focus,
            show_tabs: false,
            show_outline: true,
            outline_width: px(220.),
            floating: false,
            resizing: false,
            drag_scroll: None,
            menu: false,
            stats: false,
            metric: 0,
        };
        reader.open(paths, window, cx);
        reader
    }

    fn top(&self) -> f32 {
        if self.show_tabs && !self.pages.is_empty() {
            60.
        } else {
            32.
        }
    }

    fn activate(&mut self, index: usize, window: &mut Window, cx: &mut Context<Self>) {
        self.finish_drag();
        self.active = index.min(self.pages.len().saturating_sub(1));
        let title = self
            .pages
            .get(self.active)
            .map_or_else(|| "mdRE".into(), |p| format!("{} - mdRE", p.doc.title));
        window.set_window_title(&title);
        window.focus(&self.focus, cx);
        self.menu = false;
        self.stats = false;
        self.floating = false;
        cx.notify();
    }

    fn close(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) {
        if i >= self.pages.len() {
            return;
        }
        self.finish_drag();
        self.pages.remove(i);
        self.activate(
            if i < self.active {
                self.active - 1
            } else {
                self.active
            },
            window,
            cx,
        );
    }

    fn open(&mut self, paths: Vec<PathBuf>, window: &mut Window, cx: &mut Context<Self>) {
        if paths.is_empty() {
            return;
        }
        let documents = cx.background_spawn(async move {
            paths
                .into_iter()
                .map(|path| Document::open(&path))
                .collect::<Vec<_>>()
        });
        cx.spawn_in(window, async move |this, cx| {
            let documents = documents.await;
            let _ = this.update_in(cx, |this, window, cx| {
                let mut errors = Vec::new();
                let mut active = None;
                for result in documents {
                    match result {
                        Ok(doc) => {
                            let index = this
                                .pages
                                .iter()
                                .position(|p| p.doc.path == doc.path)
                                .unwrap_or_else(|| {
                                    if this.pages.len() == 1 && this.pages[0].doc.path.is_none() {
                                        this.pages.clear();
                                    }
                                    this.pages.push(Page::new(doc));
                                    this.pages.len() - 1
                                });
                            active.get_or_insert(index);
                        }
                        Err(err) => errors.push(err),
                    }
                }
                if let Some(active) = active {
                    if this.pages.len() > 1 {
                        this.show_tabs = true;
                    }
                    this.activate(active, window, cx);
                }
                if !errors.is_empty() {
                    show_error(&errors.join("\n"), window, cx);
                }
            });
        })
        .detach();
    }

    fn choose(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let response = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: true,
            prompt: None,
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(reply) = response.await else { return };
            let _ = this.update_in(cx, |this, window, cx| match reply {
                Ok(Some(paths)) => this.open(paths, window, cx),
                Ok(None) => window.focus(&this.focus, cx),
                Err(error) => show_error(&error.to_string(), window, cx),
            });
        })
        .detach();
    }

    fn perform(&mut self, action: Action, window: &mut Window, cx: &mut Context<Self>) {
        self.menu = false;
        self.floating = false;
        match action {
            Action::Open => self.choose(window, cx),
            Action::New => {
                self.pages.push(Page::new(Document::blank(self.next_blank)));
                self.next_blank += 1;
                if self.pages.len() > 1 {
                    self.show_tabs = true;
                }
                self.activate(self.pages.len() - 1, window, cx);
            }
            Action::Close => self.close(self.active, window, cx),
            Action::Exit => window.remove_window(),
            Action::Outline => self.show_outline = !self.show_outline,
            Action::Tabs => self.show_tabs = !self.show_tabs,
        }
        cx.notify();
    }

    fn navigate(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let key = &event.keystroke;
        let modifiers = key.modifiers;
        if modifiers.alt || modifiers.platform {
            return;
        }
        let name = key.key.as_str();
        if modifiers.control {
            let count = self.pages.len();
            let action = match (name, modifiers.shift) {
                ("o", false) => Some(Action::Open),
                ("t", false) => Some(Action::New),
                ("w", false) => Some(Action::Close),
                ("k", false) => Some(Action::Outline),
                ("b", true) => Some(Action::Tabs),
                _ => None,
            };
            if let Some(action) = action {
                return self.perform(action, window, cx);
            }
            if count > 0 {
                let index = match name {
                    "tab" if modifiers.shift => Some((self.active + count - 1) % count),
                    "pageup" => Some((self.active + count - 1) % count),
                    "tab" | "pagedown" => Some((self.active + 1) % count),
                    "9" => Some(count - 1),
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" => {
                        Some((name.as_bytes()[0] - b'1') as usize)
                    }
                    _ => None,
                };
                if let Some(i) = index {
                    if i < count {
                        self.activate(i, window, cx);
                    }
                    return;
                }
            }
            if !matches!(name, "home" | "end") {
                return;
            }
        }

        match name {
            "escape" => {
                self.menu = false;
                self.floating = false;
                self.stats = false;
                self.finish_drag();
                window.focus(&self.focus, cx);
            }
            "f11" => window.toggle_fullscreen(),
            "tab" if modifiers.shift => window.focus_prev(cx),
            "tab" => window.focus_next(cx),
            _ => {
                let Some(page) = self.pages.get_mut(self.active) else {
                    return;
                };
                let delta = page.scroll.viewport_bounds().size.height * 0.9;
                match name {
                    "home" => page.scroll.scroll_to(ListOffset::default()),
                    "end" => page.end(),
                    "pageup" => page.scroll.scroll_by(-delta),
                    "pagedown" => page.scroll.scroll_by(delta),
                    "up" => page.scroll.scroll_by(px(-25.6)),
                    "down" => page.scroll.scroll_by(px(25.6)),
                    _ => return,
                }
            }
        }
        cx.notify();
    }

    fn finish_drag(&mut self) {
        self.resizing = false;
        if self.drag_scroll.take().is_some()
            && let Some(page) = self.pages.get(self.active)
        {
            page.scroll.scrollbar_drag_ended();
        }
    }
}

impl Render for Reader {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let mut face = font("Open Sans");
        face.fallbacks = Some(FontFallbacks::from_fonts(vec![
            "Microsoft YaHei UI".into(),
            "Segoe UI Emoji".into(),
        ]));
        let mut root = div()
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::navigate))
            .on_drop(cx.listener(|this, paths: &ExternalPaths, window, cx| {
                this.open(paths.0.to_vec(), window, cx)
            }))
            .on_mouse_move(
                cx.listener(|this, event: &gpui::MouseMoveEvent, window, cx| {
                    if event.pressed_button != Some(MouseButton::Left) {
                        if this.resizing || this.drag_scroll.is_some() {
                            this.finish_drag();
                            cx.notify();
                        }
                        return;
                    }
                    if this.resizing {
                        this.outline_width =
                            event.position.x.clamp(px(180.), this.max_outline(window));
                        cx.notify();
                    } else if this.drag_scroll.is_some() {
                        this.drag_to(event.position.y);
                        cx.notify();
                    }
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.resizing || this.drag_scroll.is_some() {
                        this.finish_drag();
                        cx.notify();
                    }
                }),
            )
            .relative()
            .size_full()
            .flex()
            .flex_col()
            .bg(rgb(0xffffff))
            .font(face)
            .text_size(px(16.))
            .line_height(px(25.6))
            .text_color(rgb(0x4d4d4d))
            .child(self.titlebar(window, cx));
        if self.pages.is_empty() {
            root = root.child(self.empty(cx));
        } else {
            if self.show_tabs {
                root = root.child(self.tabs(cx));
            }
            let docked = self.show_outline;
            let width = self.outline_width.min(self.max_outline(window));
            let text_width = window.viewport_size().width - if docked { width } else { px(0.) };
            let mut content = div()
                .relative()
                .flex()
                .flex_1()
                .min_h(px(0.))
                .overflow_hidden();
            if docked {
                content = content.child(self.outline(width, cx));
            }
            content = content.child(self.body(text_width, window, cx));
            if !docked {
                content = content.child(self.outline(width, cx));
            }
            root = root.child(content);
        }
        if self.menu {
            root = root.child(self.application_menu(cx));
        }
        if self.stats && !self.pages.is_empty() {
            root = root.child(self.statistics());
        }
        root
    }
}

fn show_error(detail: &str, window: &mut Window, cx: &mut App) {
    let _response = window.prompt(
        PromptLevel::Warning,
        "无法打开文件",
        Some(detail),
        &["确定"],
        cx,
    );
}

fn main() {
    let paths = std::env::args_os()
        .skip(1)
        .filter(|arg| arg != "--read-only" && arg != "--")
        .map(PathBuf::from)
        .collect();
    gpui_platform::application().run(move |cx: &mut App| {
        let fonts: Vec<Cow<'static, [u8]>> = vec![
            Cow::Borrowed(include_bytes!(concat!(env!("OUT_DIR"), "/regular.ttf"))),
            Cow::Borrowed(include_bytes!(concat!(env!("OUT_DIR"), "/700.ttf"))),
            Cow::Borrowed(include_bytes!(concat!(env!("OUT_DIR"), "/italic.ttf"))),
            Cow::Borrowed(include_bytes!(concat!(env!("OUT_DIR"), "/700italic.ttf"))),
            Cow::Borrowed(include_bytes!(
                "../../../muya/src/assets/styles/fonts/DejaVuSansMono.ttf"
            )),
        ];
        if let Err(error) = cx.text_system().add_fonts(fonts) {
            eprintln!("mdRE fonts: {error:#}");
        }
        let bounds = Bounds::centered(None, size(px(1200.), px(800.)), cx);
        let opened = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(550.), px(350.))),
                titlebar: Some(TitlebarOptions {
                    appears_transparent: true,
                    title: Some("Untitled-1 - mdRE".into()),
                    ..Default::default()
                }),
                ..Default::default()
            },
            |window, cx| cx.new(|cx| Reader::new(paths, window, cx)),
        );
        cx.spawn(async move |cx| {
            if let Err(error) = opened.await {
                eprintln!("Could not open the mdRE window: {error:#}");
                std::process::exit(1);
            }
            cx.update(|cx| cx.activate(true));
        })
        .detach();
    });
}
