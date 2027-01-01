# ZNav

Ứng dụng dẫn đường từng chặn (turn-by-turn) cho đồng hồ **Amazfit Active 2 (Square)** — Zepp OS 5, API level 4.2, màn hình 390x450 — dùng cùng iPhone (app Zepp chính thức).

iOS không cho app bên thứ ba đọc thông báo của Google Maps, nên ZNav tự dẫn đường trên đồng hồ.

## Kiến trúc
- `setting/` — Settings App (chạy trong app Zepp trên iPhone): tìm và chọn điểm đến, chọn phương tiện (đi bộ / xe đạp / ô tô).
- `app-side/` — Side service (trong app Zepp): geocode (Photon), lấy tuyến (OSRM), nén thành định dạng gọn, trả lời đồng hồ qua BLE (ZML).
- `app.js`, `page/nav/` — App trên đồng hồ: đọc GPS của đồng hồ, xin tuyến một lần (`GET_ROUTE`), sau đó engine dẫn đường chạy hoàn toàn trên đồng hồ. Chỉ gọi lại điện thoại khi lệch đường (tính lại tuyến, cách nhau tối thiểu 20 giây).
- `shared/` — JS thuần (hình học, nav engine, protocol), có unit test (`test/`).
- `assets/common.s/` — ảnh mũi tên (`arrows/*.png`) và icon, sinh bằng `scripts/gen-arrows.mjs`.

Chi tiết giao thức: `docs/ARCHITECTURE.md`.

## Build / chạy thử / cài đặt
```sh
pnpm install
pnpm test                      # unit test (node --test)
pnpm run assets                # (tuỳ chọn) sinh lại ảnh mũi tên + icon
pnpm exec zeus login                # đăng nhập tài khoản Zepp
pnpm exec zeus build                # build ra dist/*.zab
pnpm exec zeus preview              # hiện mã QR
```
Trên iPhone: bật **Developer Mode** trong app Zepp (Profile -> Settings -> About -> bấm nhiều lần vào biểu tượng Zepp, rồi vào Developer Mode), quét mã QR từ `zeus preview` để cài app lên đồng hồ. Mở app **ZNav** trên đồng hồ, đặt điểm đến trong cài đặt của app trong Zepp.

## Hạn chế
- Cần điện thoại kết nối BLE để lấy tuyến (và tính lại tuyến); mất kết nối giữa chừng vẫn dẫn đường tiếp trên tuyến đã tải.
- Cần mạng trên điện thoại (Photon/OSRM là dịch vụ công cộng, không đảm bảo SLA).
- GPS của đồng hồ có thể chậm khi khởi động lạnh; độ chính xác thấp trong nhà/phố cao tầng.
- Giữ màn hình luôn sáng nên tốn pin; chưa có dẫn đường bằng giọng nói, chỉ rung.
- Phông chữ đồng hồ có thể không hiển thị đầy đủ tên đường có dấu/ký tự đặc biệt.
- Chưa kiểm thử trên đồng hồ thật khi viết scaffold này.
- Quyền riêng tư: vị trí GPS của đồng hồ được gửi tới `routing.openstreetmap.de` mỗi khi tính tuyến/tính lại tuyến (tối đa 20 giây một lần), và được gửi kèm làm gợi ý vị trí khi tìm kiếm tới `photon.komoot.io`.
