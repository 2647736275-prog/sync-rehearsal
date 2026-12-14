# 同步排练

[在线试奏](https://2647736275-prog.github.io/sync-rehearsal/)　·　[下载 Windows 主持版](https://github.com/2647736275-prog/sync-rehearsal/releases/latest/download/SyncRehearsal-Windows-x64.zip)　·　[查看现场操作指南](https://2647736275-prog.github.io/sync-rehearsal/guide.html)

一台电脑主持，全员用手机或平板扫码看自己的分谱。主持人统一控制预备拍、播放、暂停、继续、定位和回到开头。适合乐队在同一个 Wi-Fi 或热点内排练，无需云服务器和在线账号。

## 选择版本

| 版本 | 打开方式 | 适合 |
| --- | --- | --- |
| 浏览器练习版 | 打开 docs/index.html 或项目 GitHub Pages | 单人图片跟谱、示例试奏、节拍器 |
| 局域网主持版 | 从 Releases 下载 Windows x64 ZIP，完整解压后运行 SyncRehearsal.exe，或从源码启动 | 多人分谱、图片、PDF、可选 MuseScore |

网页里的「试奏示例」可直接使用，无需导入乐谱。Windows 程序没有代码签名，请只运行可信来源的版本。请勿分享自己的谱子、入场码或包含二维码的截图。

## 现场使用

1. 主持电脑与乐手连接同一个允许设备互访的可信局域网。启动程序，浏览器会打开 [主持页面](http://127.0.0.1:8765/)。
2. 设置速度、每小节拍数、含反复的总小节数、预备小节。第一份谱由主持人使用。点「添加乐手分谱」给每个声部选谱，选对热点网卡，创建排练室。
3. 点「设备入场」选择声部。每台设备用一个新码，有效期 120 秒。乐手扫码或在浏览器输入主持端显示的 HTTPS 地址和十位入场码。局域网使用临时自签名证书，先核对地址与 SHA-256 指纹，无法确认时停止访问。部分内置浏览器会阻止自签名页面，可用系统浏览器检查。
4. 主持人点「开始主持」，乐手点「准备」。确认在线人数后再点「开始」。预备拍每次重新起奏均生效。默认只有主持人开节拍器，建议用一个音箱。请保持浏览器在前台。
5. 结束排练后房间数据清空。只关网页不会停止服务，可以回到主持页结束并清空或退出程序。换曲需重新导入。

## 边界与隐私

- 仅用于可信局域网。主持入口只绑定回环地址。创建多人排练后才在指定私网地址的 9473 端口提供乐手页面，勿做公网端口映射。连接失败时检查热点隔离和私有网络防火墙。
- 同时支持一首曲目、最多 16 个声部。原文件在本机临时处理，渲染结果在内存中保存，房间访问最长 12 小时。乐手只可取自己的谱页和公共时钟。仅导入可信乐谱，使用最新的系统和转换器。
- 每声部一份 PDF、MuseScore 文件或多张按顺序选择的图片，最多 80 页、32 MB。所有声部请求合计限制 128 MB，含表单开销。图片和 PDF 的行识别为估算，可用「校准谱行」修正。复杂变拍、反复和不同设备延迟需现场核对，不适合采样级同步。
- MuseScore 需另装 MuseScore Studio 4。Windows 默认查找 C:\Program Files\MuseScore 4\bin\MuseScore4.exe，其他路径请设置环境变量 MUSESCORE_BIN。转换失败可导出 PDF。MIDI 试听使用合成音色。
- 浏览器练习版不上传图片，GitHub Pages 不运行 Python，不能单独承担多设备同步。

## 从源码启动

推荐 Python 3.12。Windows PowerShell 在项目根目录运行

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe main.py
```

macOS 或 Linux 使用 Python 3.12 创建虚拟环境，将后两条命令中的解释器改为 .venv/bin/python。未在这些系统上实测。

## 测试与构建

在已激活的虚拟环境中运行

```sh
python -m pip install pytest httpx
python -m pytest -q tests
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

浏览器测试仅使用回环地址模拟双端。Windows x64 打包时使用新的虚拟环境，先安装 requirements.txt，再安装 pyinstaller==6.22.3，执行 python build_windows.py。输出文件位于 dist/SyncRehearsal-Windows-x64.zip。构建脚本会重建同名输出目录。

## 发布与许可

GitHub 仓库可在 Settings → Pages 选择 main 分支和 /docs 目录发布单人练习版。在 Releases 附加 Windows ZIP 供主持人下载。只发布源码及构建产物，勿提交虚拟环境或个人文件。

本项目使用 MIT 许可，详见 [LICENSE](LICENSE) 和 [第三方声明](THIRD_PARTY.md)。
