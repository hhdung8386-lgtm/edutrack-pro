import type { CapacitorConfig } from '@capacitor/cli'

// App 123English cho App Store / Google Play: MỘT app chung cho học viên/phụ huynh
// (đăng nhập bằng mã học viên) và gia sư (đăng nhập tài khoản gia sư).
// Giao diện lấy từ bản build web (`dist`) đóng gói sẵn trong app.
//
// ⚠️ appId là định danh vĩnh viễn trên App Store/Google Play — đổi sau khi đã
// tải bản đầu tiên lên là thành app khác. Chốt trước khi tạo app trên App Store Connect.
const config: CapacitorConfig = {
  appId: 'vn.edu.english123.app',
  appName: '123English',
  webDir: 'dist',
  backgroundColor: '#ffffff',
  ios: {
    // WebView tự chừa tai thỏ/Dynamic Island và thanh home, không cần đổi CSS web.
    contentInset: 'always',
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: {
      // App tự ẩn màn chờ khi giao diện vẽ xong; 3 giây là chốt an toàn nếu JS lỗi.
      launchAutoHide: true,
      launchShowDuration: 3000,
      backgroundColor: '#F7EE25',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    LocalNotifications: {
      iconColor: '#29ABE2',
    },
  },
}

export default config
