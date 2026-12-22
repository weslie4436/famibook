# FamiBook 門面 — 代理進場須知

家人讀書的公開門面：https://weslie4436.github.io/famibook/ 。畫面只依自己的產品設計，不必跟別的門面一樣。

唯一要一起改的是**書桌與閱讀器**：跟 YRoom 同一份程式，來源在 `desk/`，改完跑 `D:\Mybook\tools\sync_desk.ps1`（說明見 `D:\Mybook\cairn\one-project-two-rooms.md`）。

## 架構

GitHub Pages 靜態門面 → `config.js` 的 `VAULT_ORIGIN` → 家裡保險庫（本機 HTTP＋Cloudflare 隧道）→ `F:\book`。個人鑰匙不進 git，由網址、`localStorage`、cookie 傳（見 `gate.js`）。

## 主要檔案

| 檔案 | 角色 |
|------|------|
| `config.js` | `VAULT_ORIGIN`，隧道起點（可 commit，不含鑰匙） |
| `gate.js` | 鑰匙、API、鍵盤與視窗高度 |
| `door.js` | 書櫃／個人頁產品邏輯 |
| `desk/` | 書桌與閱讀器（與 YRoom 共用） |
| `host.js` | 本機 host 輔助（若使用） |
| `app.css` | 樣式與色票（`:root`） |
| `hey.html` | 入口／邀請頁 |
| `index.html`、`read.html` | 個人頁、舊閱讀器 |

只被要求改文件或規則時，不要順手動執行期的檔案。

## 推上去

改到會上 Pages 的檔：驗證 → 提高 `?v=` → commit → push `main` → 抓線上確認（硬規則見 `.cursor/rules/always-push-github.mdc`）。不推金鑰、照片、PDF、保險庫內部資料。

## 隔離

YRoom 的鑰匙、來源、儲存鍵、保險庫完全分開：不讀寫 `yroom.*`，不連它的隧道。

iPhone／iPad／電腦三端、鍵盤、子視窗的坑：skill `ios-home-web`。
