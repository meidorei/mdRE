import {
  ElAutocomplete, ElButton, ElCol, ElConfigProvider, ElDialog, ElDivider, ElForm, ElFormItem, ElIcon,
  ElInput, ElInputNumber, ElInputTag, ElMessageBox, ElNotification, ElOption, ElPopover, ElRow,
  ElScrollbar, ElSelect, ElSlider, ElSwitch, ElTable, ElTableColumn, ElTabPane, ElTabs, ElText,
  ElTooltip, ElTree, makeInstaller
} from 'element-plus'

// Keep the complete stylesheet and the same global component names. Only
// register controls used by the editor, settings, dialogs and notifications.
export const controls = makeInstaller([
  ElAutocomplete, ElButton, ElCol, ElConfigProvider, ElDialog, ElDivider, ElForm, ElFormItem, ElIcon,
  ElInput, ElInputNumber, ElInputTag, ElMessageBox, ElNotification, ElOption, ElPopover, ElRow,
  ElScrollbar, ElSelect, ElSlider, ElSwitch, ElTable, ElTableColumn, ElTabPane, ElTabs, ElText,
  ElTooltip, ElTree
])
