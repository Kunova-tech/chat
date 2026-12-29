-- Google 表格、文档、幻灯片没开放给「知道链接的人」时，以前抓到的是登录页，卡片上写的是登录页的标题。
-- 登录页没写网站名（og:site_name），真的文件页都有：把这些改成没有名字的卡片，过一阵再抓
UPDATE link_previews
SET title = NULL, description = NULL, image_id = NULL, image = NULL, image_type = NULL, image_width = NULL,
    image_height = NULL
WHERE ok AND site_name IS NULL
  AND url ~* '^https?://docs\.google\.com/(a/[^/]+/)?(spreadsheets|document|presentation)(/u/[0-9]+)?/d/[^/]+';
