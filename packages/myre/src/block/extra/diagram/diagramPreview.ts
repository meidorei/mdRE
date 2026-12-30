import type { MyRE } from '../../../myre';
import type { IDiagramState, TState } from '../../../state/types';
import type { IPreviewDiagramPayload } from '../../../ui/previewToolBar';
import { CLASS_NAMES, PREVIEW_DOMPURIFY_CONFIG } from '../../../config';
import { sanitize } from '../../../utils';
import { finalizeRenderedDiagram, renderDiagram } from '../../../utils/diagram/render';
import logger from '../../../utils/logger';
import Parent from '../../base/parent';

const debug = logger('diagramPreview:');

class DiagramPreview extends Parent {
    private _code: string;
    private _type: string;
    private _rendered = false;
    private _pending = false;
    private readonly _onClick = (event: Event) => this.clickHandler(event);
    private _cancelFinalize: (() => void) | null = null;
    static override blockName = 'diagram-preview';

    static create(myRE: MyRE, state: IDiagramState) {
        const diagramPreview = new DiagramPreview(myRE, state);

        return diagramPreview;
    }

    override get path() {
        debug.warn('You can never call `get path` in diagramPreview');
        return [];
    }

    constructor(myRE: MyRE, { text, meta }: IDiagramState) {
        super(myRE);
        this.tagName = 'div';
        this._code = text;
        this._type = meta.type;
        this.classList = ['mu-diagram-preview'];
        this.attributes = {
            spellcheck: 'false',
            contenteditable: 'false',
        };
        this.createDomNode();
        this.domNode!.addEventListener('click', this._onClick);
        this.update();
    }

    override getState(): TState {
        debug.warn('You can never call `getState` in diagramPreview');
        return {} as TState;
    }

    clickHandler(event: Event) {
        event.preventDefault();
        event.stopPropagation();

        if (this.myRE.isReadOnly) {
            if (this._rendered) {
                this.myRE.eventCenter.emit('preview-diagram', {
                    type: this._type,
                    code: this._code,
                    preview: this.domNode!,
                    label: this.domNode!.getAttribute('aria-label'),
                } satisfies IPreviewDiagramPayload);
            }
            return;
        }

        if (this.parent == null)
            return;

        const cursorBlock = this.parent.firstContentInDescendant();
        cursorBlock?.setCursor(0, 0);
    }

    private _prepareTarget() {
        this._cancelFinalize?.();
        this._cancelFinalize = null;

        // Renderers can write directly to the supplied element, even after
        // drawSVG returns while a font is loading. Retire that target before
        // starting a new preview. Completed previews keep their DOM identity.
        const previous = this.domNode!;
        if (this._pending) {
            previous.removeEventListener('click', this._onClick);
            this.createDomNode();
            this.domNode!.addEventListener('click', this._onClick);
            previous.replaceWith(this.domNode!);
        }
        const target = this.domNode!;
        target.removeAttribute('role');
        target.removeAttribute('aria-label');
        return target;
    }

    async update(code = this._code) {
        const { i18n } = this.myRE;
        const target = this._prepareTarget();
        this._pending = !!code;
        this._rendered = false;
        this._code = code;

        if (code) {
            target.textContent = i18n.t('Loading...');
            // The constructor runs before the attachment is mounted. Only
            // check membership after the first asynchronous boundary.
            const isCurrent = () => this.domNode === target && this.myRE.isBlockInDocument(this);
            const { mermaidTheme, vegaTheme, plantumlServer, sequenceTheme } = this.myRE.options;
            const { _type: type } = this;

            try {
                await renderDiagram({
                    target,
                    code,
                    type,
                    mermaidTheme,
                    vegaTheme,
                    plantumlServer,
                    sequenceTheme,
                }, isCurrent);
                if (!isCurrent())
                    return;
                this._rendered = true;
                this._cancelFinalize = finalizeRenderedDiagram(target, i18n.t('Diagram'), () => {
                    this._pending = false;
                });
            }
            catch (error) {
                if (!isCurrent())
                    return;
                this._pending = false;
                const detail
                    = error instanceof Error ? error.message : String(error);
                debug.error(`render ${type} diagram failed: ${detail}`);
                target.innerHTML = `<div class="mu-diagram-error">&lt; ${i18n.t(
                    'Invalid Diagram Code',
                )} &gt;<div class="mu-diagram-error-detail">${sanitize(
                    detail,
                    PREVIEW_DOMPURIFY_CONFIG,
                    true,
                )}</div></div>`;
            }
        }
        else {
            target.innerHTML = `<div class="${CLASS_NAMES.MU_EMPTY}">&lt; ${i18n.t(
                'Empty Diagram',
            )} &gt;</div>`;
        }
    }
}

export default DiagramPreview;
