<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'

const props = withDefaults(
  defineProps<{
    src?: string
    text?: string
    alt?: string
  }>(),
  {
    src: undefined,
    text: undefined,
    alt: ''
  }
)

const appStore = useAppStore()
const imageFailed = ref(false)
const source = computed(() =>
  props.src === undefined ? appStore.siteLogoUrl : props.src.trim()
)
const label = computed(
  () =>
    (props.text === undefined ? appStore.siteLogoText : props.text)
      .trim()
      .slice(0, 2) || 'AI'
)
const altText = computed(() => props.alt || appStore.siteName)

watch(source, () => {
  imageFailed.value = false
})
</script>

<template>
  <span class="site-logo" :class="{ 'is-text': !source || imageFailed }">
    <img
      v-if="source && !imageFailed"
      :src="source"
      :alt="altText"
      class="site-logo-image"
      @error="imageFailed = true"
    />
    <span v-else class="site-logo-text">{{ label }}</span>
  </span>
</template>

<style scoped>
.site-logo {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: inherit;
}

.site-logo-image {
  width: 82%;
  height: 82%;
  object-fit: contain;
  display: block;
}

.site-logo.is-text {
  background: linear-gradient(145deg, #0b55c4, #1a85e7 58%, #12a3aa);
  color: #fff;
}

.site-logo-text {
  max-width: 90%;
  overflow: hidden;
  font-size: clamp(9px, 45%, 18px);
  font-weight: 700;
  line-height: 1;
  text-overflow: clip;
  white-space: nowrap;
}
</style>
