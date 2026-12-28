# ADR-0028：频道文件库、在页面里预览、多选打包（「文件」页第三期）

- 状态：已接受
- 日期：2026-12-11
- 接着：ADR-0027（个人网盘）

## 背景

第二期有了每人一棵的网盘，但团队一起用的文件还是只能发在聊天里，翻消息才找得到。Word、PDF 只能下载了看，一次也只能处理一个文件。
用户看了第三期设计稿（画布上「Drive3」那几张，夜间和白天各一版，电脑和手机）说「按这版做」。

## 决定

- **频道文件库放在 `drive_items` 里**（V50）：一项要么有主人（`owner_id`，个人网盘），要么属于一个频道（`channel_id`），CHECK 挡着两个只能有一个。
  同一个文件夹里不重名的唯一索引改成按 `coalesce(owner_id, channel_id)` 算。频道删了，文件库跟着删（外键级联，存的文件事务提交后删）。
  话题（`parent_id` 不为空的频道）没有自己的文件库。聊天里的文件不会自动进文件库，要点「存到频道文件」。
- **权限**：频道成员都是「可以编辑」（看、上传、新建文件夹、改名、在库里移动）；团队负责人（也在频道里）是 owner，能删任何人的。
  普通成员只能删自己传的（`created_by`），别人的 403。不在频道但在团队里 403 `not_channel_member`，不在团队里 404（ADR-0010、ADR-0019）。
  私密频道的文件只有它的成员看得到，跟着频道成员走，不另外分享：频道里的项不能分享（400 `drive_channel_no_share`），也不能移出这个频道。
- **回收站**：在频道里删的记 `deleted_by`，进删的人的回收站（还是 30 天）；删的人或团队负责人能恢复。
- **团队空间**：频道文件库共用团队空间（表 `drive_team_quotas`，默认 20 GB，`chat.drive.default-team-quota` / `CHAT_DRIVE_DEFAULT_TEAM_QUOTA`），
  不算个人空间；不够 409 `drive_team_full`。公司管理员在「管理团队」页调（`/api/admin/drive-team-quotas/{teamId}`）。
- **在页面里预览**：图片、视频直接放；PDF 前端用 pdf.js（`pdfjs-dist`，打开时才加载，Worker 是同源文件，CSP 不用改）一页页画。
  Word、Excel、PPT 由服务器转成 PDF：自己起一个 Gotenberg（`gotenberg/gotenberg:8`，里面是 LibreOffice，容器 `docs`，只在内部网络，
  `chat.preview.url` / `CHAT_PREVIEW_URL`），一次最多转两个，转好的存成文件、`preview_key` 记下来，下次直接给；原文件改了（新上传）是新的一项。
  原文件超过 50 MB 不转（413），转换服务连不上 503 `preview_unavailable`，转不了 422 `preview_failed`，界面都叫人下载。
  转出来的 PDF 只能看，界面上写着；文件内容不写进日志。
- **多选**：前端一项项调已有的移动、删除、发到聊天接口；打包下载是新接口 `GET /api/drive/zip?ids=`，边读边写 zip（最多 500 项、2 GB、一万个文件）。
  也能把表格里的行拖到文件夹上移进去。
- **好找**：`drive_opens` 记谁什么时候在页面里打开过哪个文件，「文件」首页上面一排「最近打开」；
  `GET /api/drive/search` 按名字（ILIKE，名字开头对上的排前面）找我的、共享给我的、我在的频道库里的，不含回收站，不看文件内容。搜索页多了「文件」一组。

## 这次没做

版本历史；在网页里编辑 Office 文件；按文件内容搜索；频道文件库里再单独分享给频道外的人。

## 后果

- 正式环境多一个 `docs` 容器（大约 1 GB 内存上限），部署见 `docs/runbook.md`。它停了只影响 Office 文件的预览。
- `drive_items.owner_id` 可以为空了：按人算空间、列「我的文件」的查询都要带 `owner_id = :me`，别把频道的算进去。
- 前端网盘表格（`files/drive/DriveViews.tsx` 的 `DriveBrowser`）用在「文件」页。2026-12-28 起频道的「文件」分页只列聊天里发过的（媒体、文件、链接），不再放频道文件库；
  文件库和里面的文件还在，从左边「文件」→ 团队进去（`/files/channel/:channelId`）。
