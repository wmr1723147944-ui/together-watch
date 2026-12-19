# 双端 P2P 播放（测试功能）

在支持集数确认的房间，首次播放会询问是否开启。之后在房间「更多 → P2P 优先」改选。本机单独保存选择，不能由房主替别人开启。测试只用有权下载和上传的内容。查询会发送片名；参与 P2P 时，其他节点可以看到网络地址，也可能消耗上行、移动流量和缓存空间。

## 播放流程

原有搜片、选集、进房流程不变。先由原站给出可核对的片名、线路、集数；识别成功后，播放器优先尝试 P2P。它不能独立替代原站搜索；原站没给出身份或要求验证时，仍按原流程处理。各端不向房间发送磁力链接、种子或缓存，朋友可能用不同版本的视频，片头、删减不同时会产生进度偏差。

- 蜜柑计划、ACG.RIP：通过各站的 RSS 查找匹配标题和同站种子。拒绝跨站跳转。
- SeedHub、不太灵：通过受限的网页搜索视图尝试读取公开展示的磁力链接。需要验证、站点跳到其他域名、依赖外部脚本或没有公开链接时可能无结果。不能据此认为两站已经实播通过。
- 仅支持能确认标题和集数的单文件 MP4、M4V、WebM、MKV，大小不超过 6 GiB；具体编码仍取决于设备。不接收私人种子、合集、任意外部跟踪器和 Web Seed。只通过 DHT 等本机节点发现机制寻找数据。退出时清理当前临时文件，异常断电可能残留缓存。
- 每次打开一个新集数尝试一次，开始尝试后最多等 13 秒。无匹配、断流或解码失败时回退本集网页流程。原网页不可用时仍可能需要验证或手动换源。

## 构建和验证

安卓沿用 Gradle 构建。离线构建前联网运行 `node p2p/prepare.cjs --android` 预取依赖。Windows 从项目根目录运行 `node p2p/prepare.cjs` 生成开发用的辅助程序；正式打包命令在 desktop-app 中自动运行这一步。使用可信、更新过的 OpenJDK；正式发布前复核运行时和第三方库的许可证、签名与授权。

在 Windows 的英文路径下设置 JAVA_HOME，执行以下本地测试（不访问公网、不用真实影片）：

```powershell
node --test desktop-app/tests/peer-player.test.cjs
javac -encoding UTF-8 -cp ".review-artifacts/tw-peer/torrent.jar;.review-artifacts/tw-peer/classes" -d .review-artifacts/tw-peer-test p2p/test/LocalTest.java
java "-Djava.library.path=.review-artifacts/tw-peer/lib/x86_64" -cp ".review-artifacts/tw-peer/torrent.jar;.review-artifacts/tw-peer/classes;.review-artifacts/tw-peer-test" cloud.watchtogethernow.peer.LocalTest .review-artifacts
```

LocalTest 用合成数据启动两个仅绑定回环地址的节点，验证分片、前后跳转和错误集数拒绝。公网做种、移动设备、网络中断和实际站点的表现还要分别验证。
