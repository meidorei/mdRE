import type { MyRE } from '../../../myre';
import type { IRenderCursor } from '../../../selection/types';
import { isKeyboardEvent } from '../../../utils';
import Format from '../../base/format';
import { ScrollPage } from '../../scrollPage';

class SetextHeadingContent extends Format {
    static override blockName = 'setextheading.content';

    static create(myRE: MyRE, text: string) {
        const content = new SetextHeadingContent(myRE, text);

        return content;
    }

    constructor(myRE: MyRE, text: string) {
        super(myRE, text);
        this.classList = [...this.classList, 'mu-setextheading-content'];
        this.createDomNode();
    }

    override getAnchor() {
        return this.parent;
    }

    override update(cursor?: IRenderCursor, highlights = []) {
        return this.inlineEngine.patch(this, cursor, highlights);
    }

    override enterHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        if (event.shiftKey && !this.dropSoftBreakBeforeCursor()) {
            event.preventDefault();
            event.stopPropagation();

            return this.shiftEnterHandler(event);
        }

        const { text } = this;
        if (text.length === 0) {
            event.preventDefault();
            event.stopPropagation();

            return this.convertToParagraph(true);
        }

        const { start, end } = this.getCursor()!;

        if (start.offset === 0 && end.offset === 0) {
            event.preventDefault();
            event.stopPropagation();

            const newNodeState = {
                name: 'paragraph',
                text: '',
            };

            const newParagraphBlock = ScrollPage.loadBlock(newNodeState.name).create(
                this.myRE,
                newNodeState,
            );
            this.parent!.parent!.insertBefore(newParagraphBlock, this.parent);
            this.setCursor(start.offset, end.offset, true);
        }
        else {
            super.enterHandler(event);
        }
    }

    override backspaceHandler(event: Event) {
        const { start, end } = this.getCursor()!;
        if (start.offset === 0 && end.offset === 0) {
            event.preventDefault();
            this.convertToParagraph(true);
        }
        else {
            super.backspaceHandler(event);
        }
    }
}

export default SetextHeadingContent;
