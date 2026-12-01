# Impulse Loom · 卷积混响工作台

把演奏片段和房间脉冲响应合成为可试听的混响成片，检查峰值与过载，再导出立体声或单声道 WAV。

## 启动

```sh
npm start
```

浏览器打开 `http://127.0.0.1:8055`。本机 Node 服务提供静态文件，导入的素材在浏览器中解码和处理。可用环境变量 `PORT` 修改端口。

## 操作

打开工作台后可先试听内置木槌与房间。分别载入源和脉冲，设定修剪、尾部淡出、预延迟、干湿比例与增益。点击 Render mix，检查电平后试听或保存 WAV。

## 构建与检查

```sh
npm run check
npm test
npm run demo
```

`npm test` 运行 `test/` 下的 Node 内置测试，含房间排练的独立参考卷积校样；`npm run demo` 在 `out/` 产出原安排与编辑后两份 24 kHz 单声道 PCM16 WAV（可用 `node scripts/rehearsal-demo.mjs <目录>` 指定输出位置）。

主流程和领域约定见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
