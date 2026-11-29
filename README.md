# Impulse Loom · 卷积混响工作台

把演奏片段和房间脉冲响应合成为可试听的混响成片，检查峰值与过载，再导出立体声或单声道 WAV。

## 启动

```sh
npm start
```

浏览器打开 `http://127.0.0.1:8055`。本机 Node 服务提供静态文件，导入的素材在浏览器中解码和处理。可用环境变量 `PORT` 修改端口。

## 操作

打开工作台后可先试听内置木槌与房间。分别载入源和脉冲，设定修剪、尾部淡出、预延迟、干湿比例与增益。点击 Render mix 开始流式渲染：原声按 100 ms 分批送入工作线程，准确首秒算完即可点 Play mix 开播，不必等整轨算完；播放中若算力不足会提示等待并从原帧续播。节目与尾声完整渲染后才可 Save WAV，导出与试听使用同一批帧。

## 构建与检查

```sh
node --check server.mjs && find web -name "*.js" -exec node --check {} \;
npm test
```

主流程和领域约定见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
