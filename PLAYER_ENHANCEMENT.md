# 本机画质增强

安卓 0.3.48 和 Windows 0.6.32 的独立内置播放器支持「关闭 / 效率档 / 质量档」。默认关闭。在 Windows 播放器底栏选择；安卓点房间右上角「更多 → 本机画质增强」，或在全屏播放时点「画质增强」。房主和朋友都能选择，设置保存在各自设备，只处理已经解码的画面，不换源、不改变播放倍速或房间进度，也不处理原网页播放器、封面或弹幕。

两个客户端随包附带 [Anime4K v4.0.1](https://github.com/bloc97/Anime4K/tree/v4.0.1/glsl/Upscale) 的 x2 S / VL 模型。效率档使用 5 次 GPU 绘制，质量档使用 18 次；并非直接提供原生 4K 片源。手机发热或掉帧时可退回效率档或关闭。输入超过 1080p 像素预算、纹理尺寸超限或图形设备不支持时保留原画；安卓 HDR 保留原有色彩。只需更新客户端，无需改房间服务器。

开发说明：着色器图保存在 `desktop-app/ui/enhancement/`，Android 通过 Gradle 复制同一份文件。每个模型文件都保留上游 MIT 许可。需要重新生成时，从上述标签取得 `Anime4K_Upscale_CNN_x2_S.glsl` 和 `Anime4K_Upscale_CNN_x2_VL.glsl` 放入一个目录，执行 `node desktop-app/scripts/prepare-enhancement.cjs <目录>`；脚本先核对源文件 SHA-256。正常编译和播放都不需要下载模型。
