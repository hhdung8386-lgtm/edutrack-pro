// Chính sách bảo mật — URL bắt buộc khi nộp app lên App Store / Google Play
// (https://123english.edu.vn/chinh-sach-bao-mat), đồng thời mở được từ trong app.
import type { ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { PublicNav } from '@/components/layout/PublicNav'
import { PublicFooter, useCompanyInfo } from '@/components/layout/PublicFooter'
import { useL } from '@/stores/languageStore'

export const PRIVACY_POLICY_EFFECTIVE_DATE = '08/12/2026'

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-black tracking-tight text-slate-950 sm:text-xl">{title}</h2>
      <div className="space-y-3 text-[15px] leading-7 text-slate-700">{children}</div>
    </section>
  )
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
  )
}

export function ChinhSachBaoMatPage() {
  const L = useL()
  const company = useCompanyInfo()

  return (
    <div className="min-h-screen bg-white">
      <PublicNav />
      <main className="mx-auto max-w-3xl px-4 pb-20 pt-10 sm:px-6 sm:pt-14">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <div>
            <h1 className="text-3xl font-black tracking-tight text-slate-950 sm:text-4xl">
              {L('Chính sách bảo mật', 'Privacy Policy')}
            </h1>
            <p className="mt-2 text-sm font-semibold text-slate-500">
              {L('Hiệu lực từ', 'Effective from')} {PRIVACY_POLICY_EFFECTIVE_DATE}
            </p>
          </div>
        </div>

        <div className="mt-10 space-y-10">
          <Section title={L('1. Phạm vi áp dụng', '1. Scope')}>
            <p>
              {L(
                `Chính sách này áp dụng cho website 123english.edu.vn và ứng dụng di động 123English (iOS, Android) do ${company.owner} (mã số ${company.businessCode}) vận hành — gọi chung là "123English", "chúng tôi".`,
                `This policy applies to the website 123english.edu.vn and the 123English mobile app (iOS, Android) operated by ${company.owner} (registration no. ${company.businessCode}) — "123English", "we".`,
              )}
            </p>
            <p>
              {L(
                'Tài khoản học viên và gia sư do trung tâm cấp sau khi đăng ký với trung tâm; ứng dụng không cho tự tạo tài khoản.',
                'Student and tutor accounts are issued by the center after enrolment; the app does not offer self sign-up.',
              )}
            </p>
          </Section>

          <Section title={L('2. Dữ liệu chúng tôi thu thập', '2. Data we collect')}>
            <p className="font-semibold text-slate-900">{L('Học viên / phụ huynh', 'Students / parents')}</p>
            <Bullets items={[
              L('Họ tên học viên, mã học viên, số điện thoại và email phụ huynh.', 'Student name, student code, parent phone number and email.'),
              L('Gói học, số buổi/kim cương, lịch đã đặt, điểm danh, nhận xét và bài tập của gia sư.', 'Packages, sessions/diamonds, bookings, attendance, tutor feedback and homework.'),
              L('Ảnh đại diện (nếu bạn tự chọn tải lên), điểm thưởng và lượt đổi quà.', 'Profile photo (only if you upload one), reward points and redemptions.'),
            ]} />
            <p className="font-semibold text-slate-900">{L('Gia sư', 'Tutors')}</p>
            <Bullets items={[
              L('Họ tên, email, số điện thoại, hồ sơ giảng dạy, ảnh đại diện.', 'Name, email, phone number, teaching profile, profile photo.'),
              L('Lịch rảnh, lịch dạy, giờ vào lớp, điểm danh, lương và hợp đồng.', 'Availability, teaching schedule, class check-in time, attendance, salary and contract.'),
            ]} />
            <p className="font-semibold text-slate-900">{L('Thiết bị', 'Device')}</p>
            <p>
              {L(
                'Ứng dụng chỉ lưu phiên đăng nhập trên máy và đặt thông báo nhắc giờ học ngay trên máy (thông báo cục bộ, không gửi lên máy chủ). Chúng tôi không dùng quảng cáo, không dùng công cụ theo dõi quảng cáo và không thu thập vị trí, danh bạ.',
                'The app stores your sign-in session on the device and schedules class reminders locally on the device (not sent to our servers). We show no ads, use no advertising trackers and do not collect location or contacts.',
              )}
            </p>
          </Section>

          <Section title={L('3. Mục đích sử dụng', '3. How we use data')}>
            <Bullets items={[
              L('Sắp xếp lịch học, kết nối học viên với gia sư và tổ chức buổi học.', 'Scheduling, matching students with tutors and running classes.'),
              L('Theo dõi tiến độ, số buổi còn lại, nhắc lịch học và thông báo gia hạn gói học.', 'Tracking progress and remaining sessions, class reminders and renewal notices.'),
              L('Tính lương, đối soát và chăm sóc khách hàng.', 'Payroll, reconciliation and customer support.'),
            ]} />
          </Section>

          <Section title={L('4. Chia sẻ dữ liệu', '4. Sharing')}>
            <p>
              {L(
                'Chúng tôi không bán dữ liệu cá nhân. Dữ liệu chỉ được xử lý bởi các nhà cung cấp hạ tầng cần thiết để vận hành dịch vụ:',
                'We never sell personal data. Data is processed only by infrastructure providers needed to run the service:',
              )}
            </p>
            <Bullets items={[
              L('Google Firebase (cơ sở dữ liệu, đăng nhập, lưu trữ tệp).', 'Google Firebase (database, authentication, file storage).'),
              L('Vercel (máy chủ website).', 'Vercel (website hosting).'),
              L('Dịch vụ gửi email nhắc lịch (Resend).', 'Reminder email delivery (Resend).'),
              L('Zalo — khi trung tâm liên hệ phụ huynh qua số điện thoại bạn đã cung cấp.', 'Zalo — when the center contacts parents on the phone number you provided.'),
            ]} />
            <p>{L('Gia sư chỉ thấy thông tin học viên cần cho buổi dạy của mình.', 'Tutors only see the student details needed for their own classes.')}</p>
          </Section>

          <Section title={L('5. Lưu trữ và bảo mật', '5. Storage and security')}>
            <p>
              {L(
                'Dữ liệu được lưu trên hạ tầng Google Cloud, truyền qua kết nối mã hoá HTTPS. Chúng tôi giữ dữ liệu trong thời gian bạn còn học/dạy tại trung tâm và tối đa 24 tháng sau đó cho mục đích đối soát, trừ khi bạn yêu cầu xoá sớm hơn.',
                'Data is stored on Google Cloud infrastructure and transmitted over encrypted HTTPS. We keep it while you study/teach with us and up to 24 months afterwards for reconciliation, unless you ask us to delete it sooner.',
              )}
            </p>
          </Section>

          <Section title={L('6. Quyền của bạn và yêu cầu xoá dữ liệu', '6. Your rights and data deletion')}>
            <p>
              {L(
                'Bạn có quyền xem, sửa, tải về hoặc yêu cầu xoá dữ liệu và tài khoản của mình. Gửi yêu cầu qua email hoặc Zalo bên dưới, ghi rõ mã học viên/gia sư. Chúng tôi xác minh và xử lý trong vòng 30 ngày; dữ liệu kế toán bắt buộc lưu theo luật sẽ được ẩn danh thay vì xoá.',
                'You may view, correct, export or request deletion of your data and account. Send a request by email or Zalo below with your student/tutor code. We verify and complete it within 30 days; accounting records that the law requires us to keep are anonymised instead of deleted.',
              )}
            </p>
          </Section>

          <Section title={L('7. Trẻ em', '7. Children')}>
            <p>
              {L(
                'Học viên dưới 16 tuổi sử dụng dịch vụ thông qua tài khoản do phụ huynh đăng ký với trung tâm. Phụ huynh có thể yêu cầu xem hoặc xoá dữ liệu của con bất cứ lúc nào.',
                'Students under 16 use the service through an account their parent registers with the center. Parents may ask to view or delete their child’s data at any time.',
              )}
            </p>
          </Section>

          <Section title={L('8. Liên hệ', '8. Contact')}>
            <Bullets items={[
              `${company.owner} — ${company.registeredOffice}`,
              `Email: ${company.representative.email}`,
              `${L('Điện thoại / Zalo giáo vụ', 'Academic office phone / Zalo')}: ${company.academicPhone.label}`,
            ]} />
            <p className="text-sm text-slate-500">
              {L(
                'Chính sách có thể được cập nhật; ngày hiệu lực ở đầu trang luôn là bản mới nhất.',
                'This policy may be updated; the effective date at the top always shows the latest version.',
              )}
            </p>
          </Section>
        </div>
      </main>
      <PublicFooter />
    </div>
  )
}
