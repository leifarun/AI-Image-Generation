<template>
  <div class="global-patrol">
    <div class="placeholder">
      <div class="placeholder-icon">巡检台</div>
      <div class="placeholder-title">全局巡检台</div>
      <div class="placeholder-desc">功能待开发中</div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.global-patrol {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f4f6f9;
}

.placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  color: #909399;
}

.placeholder-icon {
  width: 72px;
  height: 72px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  background: #eef3ff;
  color: #4a7cff;
  font-size: 12px;
  letter-spacing: 2px;
}

.placeholder-title {
  color: #303133;
  font-size: 16px;
  font-weight: 600;
}

.placeholder-desc {
  font-size: 13px;
}
</style>
