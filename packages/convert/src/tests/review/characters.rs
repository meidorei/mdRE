use super::{Format, import, import_with_review, package, render, unpack};

#[test]
fn direct_character_revisions_capture_both_snapshots_per_script() {
    let source = package(&[(
        "word/document.xml",
        r#"<document><body>
        <p><r><rPr><b/><sz val="31"/><color val="AA4422"/><rPrChange author="色彩"><rPr><rFonts ascii="Arial" hAnsi="Arial" cs="Arial"/><color val="113366"/></rPr></rPrChange></rPr><t>ColorSample</t></r>
        <r><rPr><rFonts eastAsia="微软雅黑"/><color val="2367BA"/><rPrChange author="中文"><rPr><rFonts eastAsia="宋体"/><color val="447700"/></rPr></rPrChange></rPr><t>汉字样本</t></r>
        <r><rPr><sz val="36"/><rPrChange author="字号"><rPr/></rPrChange></rPr><t>字号调整</t></r>
        <r><rPr><rPrChange author="复核"><rPr><color val="1133CC"/></rPr></rPrChange></rPr><t>复核前景色</t></r>
        <r><rPr><rFonts ascii="Consolas" hAnsi="Consolas"/><color val="335577"/></rPr><t>PlainFont</t></r></p>
    </body></document>"#,
    )]);
    let review = import_with_review("docx", &source).unwrap();
    let check = |md: &str| {
        for needle in [
            "**ColorSample**",
            "15.5pt",
            "#AA4422",
            "微软雅黑",
            "#2367BA",
            "18pt",
            "Consolas",
            "#335577",
        ] {
            assert!(md.contains(needle), "{needle} in {md}");
        }
    };
    let current = import("docx", &source).unwrap();
    check(&current);
    assert!(
        !current.contains("宋体")
            && !current.contains("1133CC")
            && !current.contains("format-change")
    );
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Epub, "epub"),
    ] {
        let bytes = render(fmt, &review);
        check(&import(ext, &bytes).unwrap());
        if fmt != Format::Epub {
            let again = import_with_review(ext, &bytes).unwrap();
            assert_eq!(
                again.matches(r#"class="format-change""#).count(),
                4,
                "{again}"
            );
            for needle in [
                r#"data-before-fonts="Arial|Arial||Arial""#,
                "宋体",
                "#447700",
                "#1133CC",
                "复核",
                "字号",
            ] {
                assert!(again.contains(needle), "{needle} in {again}");
            }
            let saved = render(Format::Docx, &again);
            let files = unpack(&saved);
            let xml = &files["word/document.xml"];
            assert!(
                xml.contains(r#"<w:rFonts w:eastAsia="微软雅黑"/>"#)
                    && xml.contains(r#"<w:rFonts w:eastAsia="宋体"/>"#)
            );
            assert_eq!(xml.matches("<w:rPrChange ").count(), 4);
        }
    }
    let rtf = String::from_utf8(render(Format::Rtf, &review)).unwrap();
    assert!(rtf.contains(r"\red170\green68\blue34;") && rtf.contains(r"\fs31"));
    assert!(!rtf.contains("Arial"));
}

#[test]
fn resolved_theme_fonts_and_color_changes_follow_the_document_relationships() {
    let input = package(&[
        (
            "word/_rels/document.xml.rels",
            r#"<Relationships><Relationship Id="t" Type="theme" Target="appearance/custom.xml"/><Relationship Id="s" Type="settings" Target="prefs.xml"/></Relationships>"#,
        ),
        (
            "word/appearance/custom.xml",
            r#"<theme><themeElements>
          <clrScheme><accent1><srgbClr val="4472C4"/></accent1><accent2><srgbClr val="C0504D"/></accent2>
          <accent4><srgbClr val="FFC000"/></accent4><dk2><sysClr val="windowText" lastClr="224455"/></dk2></clrScheme>
          <fontScheme><majorFont><latin typeface="Aptos Display"/><ea typeface=""/><font script="Hans" typeface="等线 Light"/><font script="Hant" typeface="新細明體"/></majorFont>
          <minorFont><latin typeface="Calibri"/><font script="Hans" typeface="宋体"/><font script="Arab" typeface="Arial"/></minorFont></fontScheme>
        </themeElements></theme>"#,
        ),
        (
            "word/prefs.xml",
            r#"<settings><themeFontLang eastAsia="zh-CN" bidi="ar-SA"/><clrSchemeMapping t1="dark2"/></settings>"#,
        ),
        (
            "word/styles.xml",
            r#"<styles><style styleId="Base"><rPr><rFonts asciiTheme="minorHAnsi" eastAsiaTheme="minorEastAsia" cstheme="minorBidi"/><color val="943634" themeColor="accent2" themeShade="BF"/></rPr></style></styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body>
          <p><r><rPr><rFonts ascii="Stale" asciiTheme="majorAscii" eastAsiaTheme="majorEastAsia"/>
          <color val="112233" themeColor="accent1" themeTint="99" themeShade="80"/>
          <shd fill="auto" themeFill="accent4" themeFillTint="66"/>
          <rPrChange author="甲"><rPr><rStyle val="Base"/></rPr></rPrChange></rPr><t>主题</t></r></p>
          <p><r><rPr><color val="auto" themeColor="text1"/></rPr><t>映射</t></r>
          <r><rPr><color val="ADCDEE" themeColor="none"/><rFonts hAnsi="Arial" hAnsiTheme="unknown"/></rPr><t>回退</t></r></p>
        </body></document>"#,
        ),
    ]);
    let short = import("docx", &input).unwrap();
    for s in [
        "#8EAADB",
        "#FFE599",
        "Aptos Display",
        "等线 Light",
        "#224455",
        "#ADCDEE",
        "Arial",
    ] {
        assert!(short.contains(s), "{s}: {short}");
    }
    for s in ["Stale", "新細明體", "Calibri", "宋体", "#943634", "#112233"] {
        assert!(!short.contains(s), "{s}: {short}");
    }
    let review = import_with_review("docx", &input).unwrap();
    for (fmt, ext) in [(Format::Odt, "odt"), (Format::Docx, "docx")] {
        let back = import_with_review(ext, &render(fmt, &review)).unwrap();
        for s in [
            "#8EAADB",
            "#943634",
            "Calibri||宋体|Arial",
            "等线 Light",
            "主题",
        ] {
            assert!(back.contains(s), "{s}: {back}");
        }
    }
}

#[test]
fn font_resets_use_only_the_affected_default_slots_without_marking_plain_runs() {
    let src = package(&[
        (
            "word/styles.xml",
            r#"<styles>
          <docDefaults><rPrDefault><rPr>
            <rFonts ascii="Aptos" hAnsi="Aptos" eastAsia="宋体" cs="Arial"/>
            <sz val="22"/><szCs val="26"/><color val="135790"/>
          </rPr></rPrDefault></docDefaults>
          <style type="paragraph" default="1" styleId="N"><name val="Normal"/></style>
        </styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body>
          <p><r><t>朴素文字</t></r></p>
          <p><r><rPr><rPrChange author="A"><rPr><rFonts eastAsia="楷体"/><sz val="32"/></rPr></rPrChange></rPr><t>恢复</t></r></p>
          <p><r><rPr><color val="445566"/><szCs val="28"/><rPrChange author="B"><rPr/></rPrChange></rPr><t>لون</t></r></p>
        </body></document>"#,
        ),
    ]);
    let view = import("docx", &src).unwrap();
    assert!(
        view.starts_with("朴素文字\n\n")
            && view.contains("data-fonts=\"||宋体|\"")
            && view.contains("11pt"),
        "{view}"
    );
    assert!(
        !view.contains("Aptos") && !view.contains("楷体") && !view.contains("135790"),
        "{view}"
    );
    let review = import_with_review("docx", &src).unwrap();
    for key in [
        "楷体",
        "16pt",
        "#135790",
        "data-before-size-cs=\"26\"",
        "data-size-cs=\"28\"",
    ] {
        assert!(review.contains(key), "{key}: {review}");
    }
    let doc = render(Format::Docx, &review);
    let restored = import_with_review("docx", &doc).unwrap();
    assert_eq!(restored.matches("format-change").count(), 2, "{restored}");
    assert!(restored.contains("宋体") && restored.contains("楷体") && restored.contains("#135790"));
    let body = package(&[
        (
            "word/styles.xml",
            r#"<styles><style type="paragraph" default="1" styleId="a"><name val="Normal"/><rPr><rFonts ascii="Consolas"/><sz val="29"/><color val="664455"/></rPr></style></styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body><p><r><rPr><rPrChange author="A"><rPr><rFonts ascii="Arial"/></rPr></rPrChange></rPr><t>Review</t></r></p></body></document>"#,
        ),
    ]);
    let md = import_with_review("docx", &body).unwrap();
    assert!(
        md.contains("Consolas")
            && md.contains("14.5pt")
            && md.contains("#664455")
            && md.contains("data-before-fonts=\"Arial|||\""),
        "{md}"
    );
}

#[test]
fn font_size_shading_and_highlights_are_typed_not_raw_css() {
    let input = r##"<span style="font-family: 'Aptos';font-size:16px;color:#13c;background-color:#00ffff" data-highlight="cyan" data-size-cs="29" data-shading="E2DDAA">合法</span> <span style="font-family:url(foo);font-size:NaNpt;color:##FFFFFF;background-color:var(--x);position:absolute;" data-fonts="a|b|c|d" data-size-cs="65535">可见</span>"##;
    let bytes = render(Format::Docx, input);
    let parts = unpack(&bytes);
    let xml = &parts["word/document.xml"];
    for needle in [
        r#"w:ascii="Aptos""#,
        r#"<w:sz w:val="24"/>"#,
        r#"<w:szCs w:val="29"/>"#,
        r#"<w:color w:val="1133CC"/>"#,
        r#"w:highlight w:val="cyan""#,
        "E2DDAA",
        "可见",
    ] {
        assert!(xml.contains(needle), "{needle} in {xml}");
    }
    for bad in ["url(", "absolute", "65535", "FFFFFF", "NaN", "var("] {
        assert!(!xml.contains(bad), "{xml}");
    }
    let md = import("docx", &bytes).unwrap();
    assert!(
        md.contains("data-highlight=\"cyan\"") && md.contains("data-shading=\"E2DDAA\""),
        "{md}"
    );
    let back = import("odt", &render(Format::Odt, &md)).unwrap();
    assert!(
        back.contains("data-highlight=\"cyan\"") && back.contains("data-shading=\"E2DDAA\""),
        "{back}"
    );
}

#[test]
fn both_insertion_and_deletion_scopes_survive_in_either_order() {
    let md = r#"A0<span class="insertion" author="A">A1<span class="deletion" author="B">A2</span>A3</span>

B0<span class="deletion" author="A">B1<span class="insertion" author="B">B2</span>B3</span>

C0<span class="insertion" author="A">C1<span class="insertion" author="B">C2</span></span>

D0<span class="deletion" author="A">D1<span class="deletion" author="B">D2</span></span>

E0<span class="insertion" author="A"><span class="format-change" author="B" data-before="bold"><span style="color: #5A88CC;">*E1*</span></span></span>"#;
    for (fmt, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let bytes = render(fmt, md);
        let final_text = import(ext, &bytes).unwrap();
        for needle in ["A0A1A3", "B0", "C0C1C2", "D0", "E0", "*E1*"] {
            assert!(final_text.contains(needle), "{final_text}");
        }
        for absent in ["A2", "B1", "B2", "B3", "D1", "D2", "author="] {
            assert!(!final_text.contains(absent), "{absent} in {final_text}");
        }
        let reviewed = import_with_review(ext, &bytes).unwrap();
        assert!(reviewed.contains(md), "{reviewed}");
        let saved = render(Format::Docx, &reviewed);
        let files = unpack(&saved);
        let xml = &files["word/document.xml"];
        assert_eq!(xml.matches("<w:ins ").count(), 5);
        assert_eq!(xml.matches("<w:del ").count(), 4);
        assert_eq!(xml.matches("<w:delText ").count(), 6);
        assert!(xml.contains(">B2</w:delText></w:r></w:ins>"), "{xml}");
    }
}

#[test]
fn structural_row_changes_do_not_accumulate_extra_revisions_when_reopened() {
    let src = r#"| 头 | 栏 |
| --- | --- |
| <span class="row-deletion" author="A"></span>旧<span class="insertion" author="B">里</span> | [旧值](https://example.org) |
| <span class="row-insertion" author="A"></span>新<span class="deletion" author="C">移除</span> | **保留** |
| 普通 | 正文 |"#;
    let mut draft = src.to_owned();
    for _ in 0..3 {
        let doc = render(Format::Docx, &draft);
        let visible = import("docx", &doc).unwrap();
        assert!(
            visible.contains("新")
                && visible.contains("保留")
                && !visible.contains("旧")
                && !visible.contains("移除"),
            "{visible}"
        );
        draft = import_with_review("docx", &doc).unwrap();
        assert!(draft.contains(src), "{draft}");
        assert_eq!(draft.matches("<span ").count(), 4);
    }
    // Partial coverage is not a duplicate of a structural change.
    let file = package(&[(
        "word/document.xml",
        r#"<document><body><tbl><tr>
        <trPr><ins author="A"/></trPr><tc><p><ins author="A"><r><t>一个字</t></r></ins><r><t>未改</t></r></p></tc>
        </tr></tbl></body></document>"#,
    )]);
    let md = import_with_review("docx", &file).unwrap();
    assert!(
        md.contains(r#"<span class="insertion" author="A">一个字</span>未改"#),
        "{md}"
    );
}

#[test]
fn removed_table_chains_have_a_separate_depth_limit() {
    let regions=(1..=16).map(|i|format!(r#"<changed-region id="{i}"><deletion><table name="Table{i}.deleted-row-0-last"><table-row><table-cell><p>第{i}行<change change-id="{}"/></p></table-cell></table-row></table></deletion></changed-region>"#,i+1)).collect::<String>();
    let xml = format!(
        r#"<document><body><text><tracked-changes>{regions}</tracked-changes><p>当前<change change-id="1"/></p></text></body></document>"#
    );
    let odt = package(&[("content.xml", &xml)]);
    assert_eq!(import("odt", &odt).unwrap().trim(), "当前");
    let err = import_with_review("odt", &odt).unwrap_err();
    assert!(
        err.to_string().contains("nested OpenDocument deletions"),
        "{err}"
    );
}

#[test]
fn odt_crossing_ranges_balance_and_circular_deleted_content_is_consumed_once() {
    let file = package(&[(
        "content.xml",
        r#"<document><body><text>
        <tracked-changes>
        <changed-region id="1"><deletion><p>秘密<change change-id="1"/></p></deletion></changed-region>
        <changed-region id="2"><insertion><change-info><creator>甲</creator></change-info></insertion></changed-region>
        <changed-region id="3"><insertion><change-info><creator>乙</creator></change-info></insertion></changed-region>
        </tracked-changes>
        <p><change-start change-id="2"/>X<change-start change-id="3"/>Y<change-end change-id="2"/>Z<change-end change-id="3"/><change change-id="1"/></p>
    </text></body></document>"#,
    )]);
    let md = import_with_review("odt", &file).unwrap();
    assert_eq!(md.matches("秘密").count(), 1);
    assert_eq!(md.matches("author=\"乙\"").count(), 2);
    assert_eq!(md.matches("<span ").count(), md.matches("</span>").count());
    let doc = render(Format::Docx, &md);
    let visible = import("docx", &doc).unwrap();
    assert!(visible.contains("XYZ") && !visible.contains("秘密"));
}

#[test]
fn word_tracks_a_deleted_math_object_and_individual_runs_inside_another() {
    // Word may put a change inside m:r instead of around it. A removed
    // structural control must not leave a blank fraction in the final text.
    let source = package(&[(
        "word/document.xml",
        r#"<document><body><p>
        <r><t>前</t></r>
        <oMath><f><fPr><ctrlPr><del id="1" author="A"><rPr/></del></ctrlPr></fPr>
          <num><r><del id="2" author="A"><rPr/><t>a</t></del></r></num>
          <den><r><del id="3" author="A"><rPr/><t>b</t></del></r></den>
        </f></oMath>
        <r><t>后</t></r>
        <oMath><f><num>
          <r><ins id="4" author="C"><rPr/><t>cd</t></ins></r>
          <r><del id="5" author="B"><rPr/><t>a</t></del></r><r><t>b</t></r>
        </num><den><r><t>2</t></r></den></f><r><t>+</t></r><r><t>z</t></r></oMath>
        <r><t>。</t></r>
    </p></body></document>"#,
    )]);
    let current = import("docx", &source).unwrap();
    assert_eq!(current.trim(), r"前后$\frac{cdb}{2}+z$。");
    let review = import_with_review("docx", &source).unwrap();
    for span in [
        r#"<span class="deletion" author="A">$\frac{a}{b}$</span>"#,
        r#"<span class="deletion" author="B">$\frac{ab}{2}+z$</span>"#,
        r#"<span class="insertion" author="C">$\frac{cdb}{2}+z$</span>"#,
    ] {
        assert!(review.contains(span), "{span} in {review}");
    }
    let docx = render(Format::Docx, &review);
    let files = unpack(&docx);
    let xml = &files["word/document.xml"];
    assert_eq!(xml.matches("<m:oMath ").count(), 3);
    assert_eq!(xml.matches("<m:boxPr><m:ctrlPr><w:del ").count(), 2);
    assert_eq!(xml.matches("<m:boxPr><m:ctrlPr><w:ins ").count(), 1);
    assert_eq!(import("docx", &docx).unwrap(), current);
    assert_eq!(import_with_review("docx", &docx).unwrap(), review);
}

#[test]
fn nested_changes_reopen_after_formulas_and_repeat_no_footnote_or_link_data() {
    let original = r#"T0<span class="insertion" author="A">T1<span class="deletion" author="B">T2 $\frac{a}{2}$</span>T3</span>

S0<span class="deletion" author="A">S1<span class="insertion" author="B">S2 $x^{2}$</span>S3</span>

W0<span class="insertion" author="A">W1<span class="deletion" author="B">[W2](https://example.org/)</span>W3</span>

F0<span class="deletion" author="A">F1<span class="insertion" author="B">F2[^1]</span>F3</span>

[^1]: 独立脚注"#;
    let mut md = original.to_owned();
    for (fmt, ext) in [
        (Format::Docx, "docx"),
        (Format::Odt, "odt"),
        (Format::Docx, "docx"),
    ] {
        let bytes = render(fmt, &md);
        let text = import(ext, &bytes).unwrap();
        assert!(
            text.trim().ends_with("T0T1T3\n\nS0\n\nW0W1W3\n\nF0"),
            "{text}"
        );
        md = import_with_review(ext, &bytes).unwrap();
        for word in [
            "T2",
            "S2",
            "S3",
            "W2",
            "F2",
            "example.org",
            r"$\frac{a}{2}$",
            "独立脚注",
        ] {
            assert_eq!(md.matches(word).count(), 1, "{word} in {md}");
        }
        assert!(md.contains("[^1]: 独立脚注"), "{md}");
        if fmt == Format::Docx {
            let files = unpack(&bytes);
            let xml = &files["word/document.xml"];
            assert!(xml.contains("</m:oMath></w:ins></w:del><w:del "), "{xml}");
            assert!(xml.contains("</m:oMath></w:del></w:ins><w:ins "), "{xml}");
        }
    }
}

#[test]
fn repeated_kinds_reopen_around_trailing_text_for_word() {
    let src = r#"0<span class="deletion" author="A">a<span class="deletion" author="B">b2B</span>A</span>9

0<span class="insertion" author="A">a<span class="deletion" author="B">b<span class="insertion" author="C">c3C</span>B</span>A</span>9"#;
    let bytes = render(Format::Docx, src);
    let files = unpack(&bytes);
    let xml = &files["word/document.xml"];
    assert!(xml.contains("</w:del></w:del><w:del "), "{xml}");
    assert!(xml.contains("</w:ins></w:del></w:ins><w:ins "), "{xml}");
    assert_eq!(import("docx", &bytes).unwrap().trim(), "09\n\n0aA9");
    let review = import_with_review("docx", &bytes).unwrap();
    for s in ["a", "b2B", "c3C", ">B</span>", ">A</span>9"] {
        assert!(review.contains(s), "{review}");
    }
}

#[test]
fn clearing_overrides_restores_each_inherited_body_style_in_both_views() {
    let sample = package(&[
        (
            "word/styles.xml",
            r#"<styles>
            <style type="paragraph" styleId="Base" customStyle="true">
              <rPr><rFonts ascii="Arial" eastAsia="宋体"/><color val="224578"/><sz val="28"/></rPr>
            </style>
            <style type="paragraph" styleId="Report" customStyle="1">
              <basedOn val="Base"/><rPr><rFonts ascii="Consolas"/></rPr>
            </style>
            <style type="character" styleId="Note">
              <rPr><color val="777777"/><shd fill="EFEFEF"/></rPr>
            </style>
            <style type="paragraph" styleId="Heading1" customStyle="1">
              <name val="Heading 1"/><rPr><b/><sz val="42"/></rPr>
            </style>
        </styles>"#,
        ),
        (
            "word/document.xml",
            r#"<document><body>
          <p><pPr><pStyle val="Heading1"/></pPr><r><t>标题</t></r></p>
          <p><pPr><pStyle val="Base"/></pPr>
            <r><rPr><color val="2367BA"/><rPrChange author="A"><rPr/></rPrChange></rPr><t>新颜色</t></r>
            <r><rPr><rPrChange author="B"><rPr><color val="775511"/></rPr></rPrChange></rPr><t>取消颜色</t></r>
            <r><rPr><rPrChange author="C"><rPr><rFonts ascii="Courier New"/></rPr></rPrChange></rPr><t>Font</t></r>
            <r><rPr><rPrChange author="D"><rPr><sz val="36"/></rPr></rPrChange></rPr><t>字号</t></r>
          </p>
          <p><pPr><pStyle val="Report"/></pPr>
            <r><t>Mixed </t></r>
            <r><rPr><rPrChange author="E"><rPr><rFonts eastAsia="微软雅黑"/></rPr></rPrChange></rPr><t>混排</t></r>
            <r><rPr><rStyle val="Note"/><shd val="clear" fill="auto"/></rPr><t>无底纹</t></r>
          </p>
        </body></document>"#,
        ),
    ]);
    let check = |md: &str| {
        for key in [
            "# 标题",
            "data-fonts=\"Arial||宋体|\"",
            "data-fonts=\"Consolas||宋体|\"",
            "font-size: 14pt;",
            "color: #224578;",
            "color: #2367BA;",
            "color: #777777;",
        ] {
            assert!(md.contains(key), "{key}: {md}");
        }
        assert!(!md.contains("#EFEFEF") && !md.contains("21pt"), "{md}");
    };
    let current = import("docx", &sample).unwrap();
    check(&current);
    for old in ["775511", "Courier New", "微软雅黑", "18pt", "format-change"] {
        assert!(!current.contains(old), "{current}");
    }
    let review = import_with_review("docx", &sample).unwrap();
    for (kind, ext) in [(Format::Docx, "docx"), (Format::Odt, "odt")] {
        let saved = render(kind, &review);
        check(&import(ext, &saved).unwrap());
        let reread = import_with_review(ext, &saved).unwrap();
        assert_eq!(
            reread.matches("class=\"format-change\"").count(),
            5,
            "{reread}"
        );
        for before in [
            "#775511",
            "18pt",
            "data-before-fonts=\"Courier New||宋体|\"",
            "data-before-fonts=\"Consolas||微软雅黑|\"",
        ] {
            assert!(reread.contains(before), "{before}: {reread}");
        }
    }
}
