# Lịch ca & Chia tiền

Ứng dụng web tĩnh bằng HTML, CSS và JavaScript thuần. Trang được triển khai bằng GitHub Pages; dữ liệu quỹ chi tiêu đồng bộ qua Supabase Realtime.

## Tính năng

- Lịch ca ngày/đêm theo chu kỳ làm 12 tiếng, nghỉ 24 tiếng; đồng hồ dùng múi giờ Việt Nam.
- Theo dõi ca tiếp theo, ngày nghỉ lễ và các mốc giờ vào/ra theo từng ngày.
- Ghi khoản chi của Phương, Dũng, Dương; chia đều và làm tròn số tiền hiển thị theo nghìn đồng.
- Người đăng nhập bằng email sẽ tự vào quỹ công khai; mọi tài khoản đều có thể xem, thêm và xóa khoản chi trong quỹ.
- Khoản chi được lưu trong Supabase và cập nhật trực tiếp trên các thiết bị.
- Trước khi cấu hình Supabase, trang giữ chế độ lưu cục bộ và báo rõ rằng dữ liệu chưa được đồng bộ. Khoản chi cũ có thể được nhập vào nhóm sau khi kết nối.

## Chạy trên máy

Mở `index.html` trong trình duyệt.

## Thiết lập đồng bộ chi tiêu lần đầu

1. Tạo một dự án Supabase.
2. Trong SQL Editor, chạy toàn bộ `supabase/schema.sql`.
3. Tạo quỹ công khai:

   ```sql
   insert into public.shared_groups (name) values ('Quỹ chi tiêu công khai');
   ```

4. Lấy **Project URL** và **Publishable key** từ Project Settings → API Keys; điền vào `supabase-config.js`. Không dùng `secret key` hoặc `service_role` key trong trang web.
5. Trong Authentication → URL Configuration, đặt Site URL và Redirect URL là địa chỉ GitHub Pages của trang.
6. Commit và push `supabase-config.js` lên `main`. Project URL và Publishable key được thiết kế để dùng ở trình duyệt; quyền truy cập dữ liệu được giới hạn bằng schema SQL/RLS.
7. Mỗi người tạo tài khoản bằng email và đăng nhập. Không cần mã mời.

### Mở nhóm đã cài đặt trước đây

Trong SQL Editor, chạy `supabase/open-group.sql`. Tác vụ này bỏ mã mời cũ và tự thêm mọi tài khoản đã đăng nhập vào quỹ chung.

### Cho mọi thành viên xóa khoản chi

Nếu quỹ đã được triển khai trước đó, mở Supabase → SQL Editor → New query, dán nội dung `supabase/allow-group-expense-deletion.sql` rồi bấm **Run**. Sau khi áp dụng, mọi tài khoản đã đăng nhập vào quỹ có thể xóa khoản chi của nhau. Xóa là thao tác vĩnh viễn trong ứng dụng.

## Cập nhật GitHub Pages

Trang được phục vụ từ thư mục gốc của nhánh `main`. Mỗi lần đẩy commit mới lên `main`, GitHub Pages tự cập nhật trang.

## Tab Nhắc việc

- Tab mới dùng chung đăng nhập Supabase hiện có; mỗi tài khoản chỉ xem và sửa lời nhắc của chính mình nhờ Row Level Security.
- Với cơ sở dữ liệu đã chạy từ trước, chạy `supabase/task-reminders.sql` trong SQL Editor. Khi tạo project mới, `supabase/schema.sql` đã gồm cấu trúc này.
- Lời nhắc lưu theo giờ Việt Nam; có thể tạo, sửa, xóa và đánh dấu hoàn thành. Mỗi lời nhắc chỉ gửi email một lần; sửa lời nhắc sẽ đặt lại trạng thái gửi.

### Gửi email bằng Gmail

Edge Function gửi qua Gmail API bằng OAuth, không dùng Resend. Tạo OAuth client trong Google Cloud Console, bật Gmail API, rồi cấp quyền `https://www.googleapis.com/auth/gmail.send` cho chính tài khoản Gmail gửi thư. Cần lấy refresh token với quyền truy cập offline. Người gửi phải là tài khoản Gmail đã cấp quyền; người nhận được cấu hình riêng, không lấy từ email đăng nhập Supabase.

Trong Supabase → Edge Functions → Secrets, đặt các biến sau. Không ghi địa chỉ cá nhân hay token vào repo GitHub:

```text
GMAIL_CLIENT_ID
GMAIL_CLIENT_SECRET
GMAIL_REFRESH_TOKEN
GMAIL_FROM_EMAIL
REMINDER_TO_EMAIL
CRON_SECRET
```

Đặt `GMAIL_FROM_EMAIL` là hộp thư đã ủy quyền và `REMINDER_TO_EMAIL` là địa chỉ nhận cá nhân mong muốn. Tất cả lời nhắc của tài khoản trong ứng dụng sẽ được gửi đến địa chỉ nhận đã cấu hình. Sau đó triển khai `send-task-reminders` và bật cron theo phần SQL ở cuối `supabase/task-reminders.sql`. Cron kiểm tra mỗi phút.

Việc cấu hình này cấp cho Edge Function quyền gửi thư qua Gmail của tài khoản người gửi. Giữ `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, service role key và `CRON_SECRET` trong Supabase Secrets; tuyệt đối không đưa chúng vào trang GitHub Pages.

Nếu chưa cấu hình OAuth, secrets, Edge Function và cron, lời nhắc vẫn lưu được nhưng email chưa được gửi.
