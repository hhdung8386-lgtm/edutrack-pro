# App 123English (iOS / Android) — hướng dẫn phát hành

Cập nhật: 08/12/2026. Nhánh: `claude/student-teacher-app-157ef5`.

## 1. App gồm những gì

- **Một app chung** "123English" cho học viên/phụ huynh (đăng nhập bằng mã học viên) và gia sư (tài khoản gia sư). Một lần duyệt, một trang trên kho ứng dụng.
- Đóng gói bằng **Capacitor 8.6.2** từ chính bản build web (`dist`) → giao diện, dữ liệu, logic giống hệt website, không có bản code riêng phải bảo trì.
- `appId` / bundle id: **`vn.edu.english123.app`** (vĩnh viễn sau khi tải bản đầu tiên — đổi thì phải đổi trước khi tạo app trên App Store Connect / Play Console).
- Tính năng riêng của app (website không đổi):
  - Thông báo nhắc **15 phút trước giờ học** (học viên) và **giờ dạy** (gia sư) ngay trên máy, không cần server. Đăng xuất là xoá nhắc.
  - Đăng nhập Firebase chạy ổn trong WebView iOS; giữ phiên đăng nhập.
  - Link ngoài (Zalo, giáo trình, phòng học…) mở bằng trình duyệt hệ thống; nút Back Android hoạt động.
  - Màn đăng nhập gọn (ẩn các khối giới thiệu của website), có link Chính sách bảo mật.
  - **Ẩn phần chọn gói / chuyển khoản** ở tab Ví học (chỉ xem số dư + lịch sử). Lý do: Apple/Google yêu cầu bán hàng số trong app qua cổng của họ; phụ huynh vẫn gia hạn qua trung tâm / website như hiện nay.
  - Link chia sẻ (hồ sơ gia sư, phiếu đánh giá…) trỏ về `https://123english.edu.vn`, không trỏ địa chỉ nội bộ của app.
- Trang **Chính sách bảo mật**: `https://123english.edu.vn/chinh-sach-bao-mat` (cần lên production trước khi nộp app). Nội dung là bản nháp, sếp cần đọc và duyệt.

## 2. Việc chỉ người có tài khoản làm được (đường găng)

| # | Việc | Ai | Thời gian |
|---|------|----|-----------|
| 1 | Đăng ký **Apple Developer Program** dạng tổ chức (cần mã **D-U-N-S** của hộ kinh doanh/công ty), phí 99 USD/năm | Chủ doanh nghiệp | D-U-N-S 5–14 ngày, Apple duyệt 1–3 ngày |
| 2 | Đăng ký **Google Play Console** (25 USD một lần, xác minh danh tính tổ chức) | Chủ doanh nghiệp | 2–7 ngày |
| 3 | Tạo app trên App Store Connect với bundle id ở trên; tạo **App Store Connect API key** (quyền App Manager) | Admin tài khoản Apple | 30 phút |
| 4 | Tạo keystore ký Android (giữ bí mật, mất là không cập nhật được app) | Kỹ thuật | 15 phút |
| 5 | Thêm GitHub Secrets (danh sách ở đầu `.github/workflows/mobile-app.yml`) | Admin GitHub | 15 phút |
| 6 | Tạo **tài khoản demo** cho người duyệt: 1 mã học viên thử + 1 tài khoản gia sư thử, có sẵn vài buổi đã đặt | Giáo vụ | 30 phút |
| 7 | Ảnh chụp màn hình (iPhone 6.9" + 6.5", Android phone), mô tả, từ khoá, danh mục **Education**, độ tuổi 4+, khai báo quyền riêng tư (App Privacy / Data safety) theo trang Chính sách bảo mật | Marketing + kỹ thuật | 1 ngày |

## 3. Build và tải lên

Máy Windows không build được iOS, nên dùng GitHub Actions (máy macOS của GitHub):

1. GitHub → Actions → **Mobile app** → *Run workflow*.
2. Lần đầu: chọn `both`, **bỏ chọn** *release* → kiểm tra app biên dịch được (Android ra file APK cài thử; iOS build cho Simulator).
3. Khi đủ secrets: chọn *release*, nhập `build_number` (tăng dần 2, 3, 4…) → iOS tự ký và lên **TestFlight**; Android ra file `.aab` để tải lên Play Console.

Build trên máy (Android Studio / Xcode):

```powershell
Copy-Item D:\trackingplatium\.env .env.production.local
npm run mobile:android
```

`npm run mobile:build` từ chối chạy nếu thiếu cấu hình Firebase hoặc trỏ sai project (`edutrack-pro-78f59`). File `.env.production.local` không bị commit.

## 4. Rủi ro khi duyệt và cách đã xử lý

| Quy định | Rủi ro | Đã làm |
|---|---|---|
| Apple 4.2 (app chỉ là website bọc lại) | Cao nếu chỉ bọc web | Thông báo nhắc giờ học trên máy, màn đăng nhập riêng cho app, link ngoài mở đúng cách. Nên thêm push từ server ở bản 1.1 |
| Apple 3.1.1 / Google Payments (bán gói trong app) | Cao | Ẩn chọn gói/chuyển khoản trong app |
| Apple 5.1.1 (chính sách bảo mật, xoá dữ liệu) | Trung bình | Trang chính sách + mục yêu cầu xoá dữ liệu; app không cho tự tạo tài khoản |
| Apple 2.1 (người duyệt không đăng nhập được) | Cao | Cần tài khoản demo (mục 2.6) |
| Chỉ iPhone ở bản 1.0 | — | `TARGETED_DEVICE_FAMILY = 1` để không phải làm ảnh iPad; mở iPad ở bản sau |

## 5. Rủi ro bảo mật nên xử lý trước khi app lên kho

`firestore.rules` cho phép **đọc công khai** collection `students` (cùng vài collection khác). Đây là thiết kế cũ để cổng phụ huynh tra mã học viên không cần đăng nhập — website hiện tại đã như vậy, app không làm nặng thêm, nhưng app công khai trên kho sẽ thu hút người dò dữ liệu (tên, SĐT phụ huynh). Cách sửa: chuyển cổng phụ huynh sang đọc qua Cloud Function theo từng mã học viên rồi khoá đọc công khai. Việc này đụng Firebase rules nên **chưa làm**, cần sếp duyệt riêng.

## 6. Chưa kiểm thử được

- Chưa chạy app trên iPhone/Android thật và chưa build APK/IPA trên máy (máy chưa có Android SDK đã chấp nhận giấy phép, không có Mac). Đã kiểm tra: typecheck, 25 bộ test, build web, `cap sync` cho cả hai nền tảng, giao diện app giả lập trên trình duyệt ở 320–375px.
- Quy trình ký/tải lên trong workflow chưa chạy thử vì chưa có tài khoản Apple/Google.
