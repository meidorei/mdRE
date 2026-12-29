use crate::{Reader, chrome::Action, labels, stroke};
use gpui::{Context, MouseButton, Pixels, Role, Window, div, prelude::*, px, rgb, uniform_list};

impl Reader {
    pub fn max_outline(&self, window: &Window) -> Pixels {
        (window.viewport_size().width - px(320.)).clamp(px(180.), px(600.))
    }

    pub fn outline(&self, width: Pixels, cx: &mut Context<Self>) -> impl IntoElement {
        let expanded = self.show_outline;
        let visible = expanded || self.floating;
        let page = &self.pages[self.active];
        let icon = if expanded {
            stroke(
                20.,
                1.4,
                0x6b737b,
                &[
                    &[(9., 5.), (4., 10.), (9., 15.)],
                    &[(15., 5.), (10., 10.), (15., 15.)],
                ],
            )
        } else {
            stroke(
                20.,
                1.4,
                0x6b737b,
                &[
                    &[(3., 5.), (17., 5.)],
                    &[(3., 10.), (13., 10.)],
                    &[(3., 15.), (10., 15.)],
                ],
            )
        };
        let toggle = div()
            .id("outline-toggle")
            .role(Role::Button)
            .focusable()
            .tab_stop(true)
            .aria_label(if expanded {
                labels::COLLAPSE
            } else {
                labels::EXPAND
            })
            .size(px(32.))
            .cursor_pointer()
            .flex()
            .justify_center()
            .items_center()
            .rounded_sm()
            .hover(|s| s.bg(rgb(0xf2f2f2)))
            .focus_visible(|s| s.bg(rgb(0xf2f2f2)))
            .on_click(cx.listener(|this, _, window, cx| this.perform(Action::Outline, window, cx)))
            .child(icon);
        let mut panel = div()
            .id("outline")
            .flex()
            .flex_col()
            .flex_shrink_0()
            .text_color(rgb(0x5d6370))
            .text_size(px(13.))
            .px(px(8.))
            .pt(px(24.))
            .when(expanded, |d| d.relative().h_full().w(width))
            .when(!expanded, |d| {
                d.absolute()
                    .left(px(0.))
                    .top(px(0.))
                    .when(visible, |d| {
                        d.h_full().w(width).occlude().bg(rgb(0xffffff)).shadow_md()
                    })
                    .on_hover(cx.listener(|this, over: &bool, _, cx| {
                        if this.floating != *over {
                            this.floating = *over;
                            cx.notify();
                        }
                    }))
            })
            .child(
                div()
                    .flex()
                    .items_center()
                    .h(px(32.))
                    .flex_shrink_0()
                    .mb(px(8.))
                    .gap(px(8.))
                    .child(toggle)
                    .when(expanded, |d| d.child(labels::OUTLINE)),
            );
        if visible {
            if page.doc.headings.is_empty() {
                panel = panel.child(
                    div()
                        .flex_1()
                        .flex()
                        .justify_center()
                        .items_center()
                        .child(labels::EMPTY),
                );
            } else {
                let headings = &page.doc.headings;
                let mut items = Vec::new();
                let mut ancestors = Vec::new();
                let mut hide_below = usize::MAX;
                for (i, heading) in headings.iter().enumerate() {
                    if heading.level > hide_below {
                        continue;
                    }
                    while ancestors
                        .last()
                        .is_some_and(|level| *level >= heading.level)
                    {
                        ancestors.pop();
                    }
                    let folded = page.folded.contains(&i);
                    hide_below = if folded { heading.level } else { usize::MAX };
                    let branch = headings
                        .get(i + 1)
                        .is_some_and(|next| next.level > heading.level);
                    items.push((i, ancestors.len(), branch, folded));
                    ancestors.push(heading.level);
                }
                let view = cx.entity();
                let tree = uniform_list("toc-tree", items.len(), move |range, _, cx| {
                    let reader = view.read(cx);
                    let toc = &reader.pages[reader.active].doc.headings;
                    range
                        .map(|visible| {
                            let (i, depth, branch, folded) = items[visible];
                            let heading = &toc[i];
                            let row = heading.row;
                            let title = heading.title.clone();
                            let target = view.clone();
                            let mut line = div()
                                .id(("heading", i))
                                .role(Role::Button)
                                .aria_label(title.clone())
                                .cursor_pointer()
                                .flex()
                                .items_center()
                                .w_full()
                                .h(px(26.))
                                .pl(px(10. * depth as f32))
                                .rounded_sm()
                                .text_size(px(14.))
                                .line_height(px(26.))
                                .hover(|s| s.bg(rgb(0xf2f2f2)).text_color(rgb(0x21b56f)))
                                .on_click(move |_, window, cx| {
                                    target.update(cx, |this, cx| {
                                        this.pages[this.active].jump(row);
                                        this.floating = false;
                                        window.focus(&this.focus, cx);
                                        cx.notify();
                                    })
                                });
                            if branch {
                                let target = view.clone();
                                let arrow = if folded {
                                    stroke(12., 0.9, 0x909399, &[&[(4., 2.), (8., 6.), (4., 10.)]])
                                } else {
                                    stroke(12., 0.9, 0x909399, &[&[(2., 4.), (6., 8.), (10., 4.)]])
                                };
                                line = line.child(
                                    div()
                                        .id(("fold", i))
                                        .size(px(24.))
                                        .flex_shrink_0()
                                        .flex()
                                        .justify_center()
                                        .items_center()
                                        .child(arrow)
                                        .on_click(move |_, _, cx| {
                                            cx.stop_propagation();
                                            target.update(cx, |this, cx| {
                                                let folded = &mut this.pages[this.active].folded;
                                                if !folded.remove(&i) {
                                                    folded.insert(i);
                                                }
                                                cx.notify();
                                            });
                                        }),
                                );
                            } else {
                                line = line.child(div().w(px(24.)).flex_shrink_0());
                            }
                            div().pt(px(8.)).w_full().child(
                                line.child(
                                    div()
                                        .min_w(px(0.))
                                        .overflow_hidden()
                                        .text_ellipsis()
                                        .whitespace_nowrap()
                                        .child(title),
                                ),
                            )
                        })
                        .collect()
                })
                .size_full()
                .track_scroll(&page.outline);
                panel = panel.child(div().flex_1().min_h(px(0.)).pb(px(12.)).child(tree));
            }
        }
        if expanded {
            panel = panel.child(
                div()
                    .id("resize-outline")
                    .absolute()
                    .right(px(0.))
                    .top(px(0.))
                    .w(px(3.))
                    .h_full()
                    .cursor_col_resize()
                    .hover(|s| s.bg(rgb(0xdedede)))
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|this, _, _, _| this.resizing = true),
                    ),
            );
        }
        panel
    }
}
