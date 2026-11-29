# Impulse Loom · 卷积混响工作台

把演奏片段和房间脉冲响应合成为可试听的混响成片，检查峰值与过载，再分别试听和保存 48 kHz 母版与 24 kHz 展厅版 PCM16 WAV。

## 启动

```sh
npm start
```

浏览器打开 `http://127.0.0.1:8055`。本机 Node 服务提供静态文件，导入的素材在浏览器中解码和处理。可用环境变量 `PORT` 修改端口。

## 操作

打开工作台后可先试听内置木槌与房间。分别载入源和脉冲（44.1 或 48 kHz 单／双声道 PCM16 WAV，源与房间可异率），设定修剪、尾部淡出、预延迟、干湿比例与增益。点击 Render mix，同一次混响生成 48 kHz 母版与 24 kHz 展厅版：检查两版电平后分别试听或保存 WAV。

## 构建与检查

```sh
node --check server.mjs && find web test -name "*.js" -o -name "*.mjs" | xargs -I{} node --check {}
npm test
```

主流程和领域约定见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
