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

### Bật gửi email tự động

1. Xác minh domain gửi thư và tạo API key trong Resend. Địa chỉ `FROM_EMAIL` phải thuộc domain đã xác minh.
2. Cài Supabase CLI từ tài liệu chính thức, đăng nhập và liên kết đúng project:

   ```powershell
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase secrets set RESEND_API_KEY=re_... FROM_EMAIL="Nhịp Sống <nhacviec@your-domain.com>" CRON_SECRET="a-long-random-secret"
   supabase functions deploy send-task-reminders --no-verify-jwt
   ```

3. Trong Supabase SQL Editor, bật `pg_cron` và `pg_net`, rồi chạy hai lệnh `vault.create_secret` và `cron.schedule` ở cuối `supabase/task-reminders.sql` sau khi thay URL project và một secret ngẫu nhiên dài.
4. Tác vụ kiểm tra mỗi phút. Không đưa Resend API key, service role key hoặc CRON_SECRET vào mã giao diện.

Nếu chưa triển khai Edge Function và cron, danh sách lời nhắc vẫn lưu/đồng bộ bình thường, nhưng email chưa được gửi.
