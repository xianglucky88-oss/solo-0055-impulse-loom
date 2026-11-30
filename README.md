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
npm test
```

`proof/unit-test.mjs` 验证流式卷积与离线卷积逐码一致、混响节点分块无关、重采样块边界无关；`proof/engine-test.mjs` 验证旧声切断零泄漏、监听延迟上限、零帧捕获与完整尾声 WAV；`proof/proof-runner.mjs` 用一个 44.1 kHz 模拟设备端到端校样录音引擎：干录区间、起录锁定、换房、T+4800 另存、T+28800 停录、旧声切断、完整尾声、干 WAV 逐码还原、重导零码差、监听与两份混响逐帧对齐、监听延迟 ≤2400、孤立反射 ≥256 码，以及设备拒绝/取消/零帧保留上一份可用源。

语法检查：

```sh
node --check server.mjs && find web proof -name "*.js" -exec node --check {} \;
```

主流程和领域约定见 [PROJECT_SPEC.md](PROJECT_SPEC.md)。
