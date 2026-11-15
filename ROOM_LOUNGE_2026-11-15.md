# 同看放映厅：更新方式

这次更新分两部分：顶栏和准备播放的画面随客户端更新，聊天区、在线成员和消息气泡随服务器更新。没有修改选集、播放手势、房间同步和观看历史。

## 安装客户端

- 安卓：直接覆盖安装 `TogetherWatch-Android-0.3.43.apk`，不要先卸载。
- Windows：关闭旧版，完整解压 `TogetherWatch-Windows-0.6.29-x64.zip` 到新文件夹，从里面打开 `TogetherWatch.exe`。

## 更新服务器

在腾讯云终端**一行一行执行**，上一步报错就停下。建议等大家离开房间再重启。

```bash
cd /home/ubuntu/together-watch
git pull --ff-only
sudo docker compose --env-file .env.server up -d --build app
sudo docker compose --env-file .env.server ps
```

等 app 显示 healthy，退出房间再进入。只上传客户端安装包不会更新聊天区，也不会自动发布更新提醒。

如果第二行连接 GitHub 失败：上传 `together-watch-room-lounge-20261115-full.bundle` 到 `/home/ubuntu/`，在仓库目录改用下面三行，每行成功后再执行下一行。合并后再执行上面的两行 Docker 指令。

```bash
git bundle verify /home/ubuntu/together-watch-room-lounge-20261115-full.bundle
git fetch /home/ubuntu/together-watch-room-lounge-20261115-full.bundle refs/heads/main
git merge --ff-only FETCH_HEAD
```

如果提示本地修改冲突或无法快进，请停下，不要强制覆盖。
