# WP5b：中立詢價與可信證據候選（OFFLINE / HOLD）
此候選只在記憶體 SQLite 與合成 fixtures 實作，不修改舊兩欄 LINE prepare、既有發號、Google attribution/ledger/outbox、真正 GTM/GA4 或外部網路行為。新 0020/0021 是 additive draft migration，不得套正式 D1。既有 0019 HOLD-only 不變。

- 0020：合法原 HY 伺服器發號後，經授權的第一方首次觀察收據與原同意唯一綁定。先驗真實已核發 token 對應 request/status/channel/issuance time，並在同一 SQLite INSERT predicate 再次核驗，原兩欄回應不因量測拒絕而改。入口未掛任何 production handler。
- FIRST_PARTY_OBSERVED 是本方原始經核實的伺服器觀察時間，**不是 OpenAI 發行的原始點擊時間**。目前無可信 provider lookup/觀察權威正式配置。不得使用瀏覽器時鐘、重新造訪時刻或自填資料當成已證明原始觀察。固定 30 天不續期，未知／過期 HOLD。官方 [Preserve OpenAI click IDs](https://developers.openai.com/ads/conversions-api/preserve-click-ids) 的政策可能更寬，本工程保持較嚴格條件，不在此裁決正式啟用。
- 原始 LINE 訊息簽章基於真正 bytes，subject HMAC/kid、事件/message SHA、獨立 ECDSA P-256 非匯出私鑰簽發／只持有公鑰的驗證者、簽發者 kid、資格收據與已驗canonical content皆有精確綁定。簽章具隨機性，attestation_sha256 綁定驗證後的 canonical content（含issuer kid）而非簽章亂數，因此同事件重簽不重建 claim。新模式仍須合法公鑰註冊與輪替審核；Web Crypto P-256 支援見 [Cloudflare 官方文件](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)。資格受控 adapter 尚未有真實 principal 與業務證據來源；role 字串單獨不是授權。異人同 HY、unsend（含反序）、重播均採保守隔離；無原始 LINE 內容、人名/電話、subject 原碼、私密 key 儲存或正式發送。
- 0021：原子 30 秒租約 + attempt ledger，精確版本、固定 inquiry UUID 作 event_id，獨立 mock retry 批准，撤回/unsend先於commit拒送，在commit之後仍重新查當前資格；若已在途不能宣稱追回。逾時 UNKNOWN，可另批同 UUID 重試，撤回不再重試。2xx 只 MOCK_HTTP_OK_UNCONFIRMED，無 SENT / provider acceptance，無 fetch 或 URL/設定讀取；獨立模擬 cleanup 不會發送。D1 batch transaction 不等同跨外部 HTTP 的 transaction，[Cloudflare D1 batch 官方文件](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)。
- Collect、validate、live send 分開關閉；新 mock、cleanup 各自獨立預設OFF，測例只走本地 synthetic 注入。真正的同意撤回與資料清除工作不能被停發阻斷。原件只在合法私人環境限制，測試無真資料。
- Privacy dormant URL scrub 只是隔離資料提供 helper，不代表第三方 GTM script 讀不到完整 window.location、初始 HTTP 之 CDN/edge log 或 Referer 安全。正式前必須由Owner核實現有真正容器設定、query處理、轉介政策與日誌（不在本輪操作），實測拒絕/撤回/有無各來源。
- 真實發布 prerequisites：核准 capture 時間政策（保留嚴格 unknown HOLD 或正式採用 FIRST_PARTY_OBSERVED）、同意 notice/保存與原件、角色/RBAC/Reviewer 與真實獨立 issuer、key custody 與 kid rotation/撤回、不重新啟用無歷史來源、受控 server adapter 非阻塞失敗降級及真實受限整合測試。導入 migration、validate_only 真外送、live send 逐項獨立批准。2xx 不能取代實際 provider 收件驗證。
- #88 仍為獨立 Draft，0018 先套再用新版 webhook INSERT；現役 0017 歷史恢復、0018/0019 真名稱故障測例均保留。可逆 rollback 用相容舊程式保留 schema，不回寫 migration ledger、不可刪除歷史資料。原生 Wrangler 未證明本輪本機 PASS；全部 SQLite 受控測例和正式必要CI分開。
- 沒有改正式站、Ads、GTM、DNS、GBP、舊站、真詢價或 conversion，未證明廣告零曝光問題已解決，應由平台另案追查。

### 新增限域P1防護（仍為Draft，不可啟用）
- 中立綁定必須由真實既有伺服器發號提供ExactIssuedLine，不存在、偽造或省略時拒絕。用途授權必須為OAI_NEUTRAL_MEASUREMENT。SQLite原子條件再核真row，保存不可變issued_at_ms，發號前事件HOLD。
- 合法scope、現役grant、時序在同一批SQL約束LINE claim/replay/unsend及所有conflict更新；未知/無同意/已撤回或過期事件不保存任何hash。未知反序unsend不存全域tombstone，故更不能推論未撤回；真資格來源需可信完整生命週期查核。缺此authority不能qualified或派送。
- 獨立cleanup預設OFF，須明確授權maxAgeMs與必要30日terminalBindingHoldMs及policy receipt。按原發號時間封閉scope、清oppref及LINE證據，不自動清除MOCK attempt ledger（可能仍有不可確定在途結果），既有sender重新查核並取消/UNKNOWN、不重試；另行確定terminal attempt retention的合法權責。本輪沒有任何真實保留政策。終端綁定hash只在上述獨立明確批核的有界30日以防舊HY復活，其後清除；原grant仍關閉、舊發號時間不能再捕獲。
- 0020歷史draft與新候選checksum/schema不同，確切舊schema即使IF NOT EXISTS replay仍被fingerprint拒絕。實際持久庫狀態UNKNOWN，若證實先前版本已套，只有另核准forward-only migration與保資料測例可變更；不得重放、重寫ledger或刪表。詳WP5B_DRAFT_0020_FORWARD_ONLY.md。
