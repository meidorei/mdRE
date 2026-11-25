<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import en from 'element-plus/es/locale/lang/en'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import { DEFAULT_LANGUAGE } from 'common/appIdentity'

const { locale } = useI18n()
const componentLocale = computed(() => locale.value === DEFAULT_LANGUAGE ? zhCn : en)
</script>

<template>
  <div id="app">
    <el-config-provider :locale="componentLocale">
      <router-view />
    </el-config-provider>
  </div>
</template>
