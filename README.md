# Lịch ca & Chia tiền

Ứng dụng web tĩnh bằng HTML, CSS và JavaScript thuần. Trang được triển khai bằng GitHub Pages; dữ liệu quỹ chi tiêu đồng bộ qua Supabase Realtime.

## Tính năng

- Lịch ca ngày/đêm theo chu kỳ làm 12 tiếng, nghỉ 24 tiếng; đồng hồ dùng múi giờ Việt Nam.
- Theo dõi ca tiếp theo, ngày nghỉ lễ và các mốc giờ vào/ra theo từng ngày.
- Ghi khoản chi của Phương, Dũng, Dương; chia đều và làm tròn số tiền hiển thị theo nghìn đồng.
- Người đăng nhập bằng email sẽ tự vào quỹ công khai; mọi tài khoản đều có thể xem, thêm và xóa khoản chi trong quỹ.
- Khoản chi được lưu trong Supabase và cập nhật trực tiếp trên các thiết bị.
- Trước khi cấu hình Supabase, trang giữ chế độ lưu cục bộ và báo rõ rằng dữ liệu chưa được đồng bộ. Khoản chi cũ có thể được nhập vào nhóm sau khi kết nối.
- Tạo quiz từ bảng Excel `.xlsx`, file Word `.docx` hoặc PDF có văn bản; xem trước, sửa câu hỏi/đáp án rồi chia sẻ bằng đường dẫn hoặc PIN 6 chữ số.
- Người học có thể vào bằng PIN hoặc link, trả lời từng câu, xem tiến độ, đáp án đúng và điểm cuối bài. Không cần đăng nhập để học.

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
- Lời nhắc lưu theo giờ Việt Nam; có thể tạo, sửa, xóa và đánh dấu hoàn thành. Mỗi lời nhắc gửi một tin Telegram; sửa lời nhắc sẽ đặt lại trạng thái gửi.

### Gửi lời nhắc qua Telegram

1. Tạo bot Telegram qua [@BotFather](https://t.me/BotFather) và lấy bot token.
2. Trong Supabase → Edge Functions → Secrets, đặt `TELEGRAM_BOT_TOKEN`. Giữ token ở Supabase, không đưa lên GitHub.
3. Chạy `supabase/task-reminders.sql` trong SQL Editor để tạo liên kết Telegram cho từng tài khoản và chuyển lịch nhắc khỏi Gmail.
4. Triển khai Edge Function `send-task-reminders`. Cron đã kiểm tra mỗi phút; hàm sẽ tự đăng ký webhook Telegram ở lần chạy kế tiếp.
5. Mỗi người đăng nhập, bấm **Kết nối Telegram** trong tab Nhắc việc rồi bấm **Start** trong cuộc trò chuyện bot. Sau khi kết nối, có thể bật gửi Telegram cho từng lời nhắc.

Kết nối Telegram được lưu theo người dùng; bot chỉ gửi lời nhắc tới chính tài khoản đã liên kết. Chat ID và bot token không xuất hiện trong mã trình duyệt. `CRON_SECRET` hiện có được dùng để xác thực cron và webhook Telegram.

## Tab Học bằng Quiz

- Trong Supabase SQL Editor, chạy `supabase/quiz.sql` một lần để tạo bảng quiz, lượt học, quyền RLS và các RPC công khai cho link/PIN.
- Người tạo đăng nhập bằng cùng tài khoản email của ứng dụng, tải file `.xlsx`, `.docx` hoặc PDF, kiểm tra phần xem trước và tự đánh dấu đáp án đúng trước khi lưu. Excel được đọc từ worksheet đầu tiên và cần có hàng tiêu đề `Câu hỏi`, các cột lựa chọn `A`–`D` và cột `Đáp án`.
- Để nhận diện tự động ổn định, mỗi câu nên có dạng `Câu 1: ...`, các lựa chọn `A. ...`, `B. ...` (có thể thêm C/D), và dòng `Đáp án: B`. Nếu tài liệu dùng bố cục khác, chỉnh câu hỏi trong bản xem trước hoặc thêm câu thủ công.
- PDF cần có lớp văn bản có thể chọn/bôi đen. PDF scan dạng ảnh chưa được OCR.
- Người học mở link chia sẻ hoặc nhập PIN 6 chữ số. Đáp án được trả qua RPC khi người học chọn câu; bảng quiz không cấp quyền đọc trực tiếp cho tài khoản công khai. Kết quả mỗi lượt được lưu, còn màn hình hiện điểm và phần ôn đáp án.
- Bộ đọc DOCX và PDF được tải từ jsDelivr khi mở trang; cần kết nối mạng để nhập file.
