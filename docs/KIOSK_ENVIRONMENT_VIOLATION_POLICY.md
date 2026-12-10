# Chính sách quét môi trường Kiosk

Nguồn hiện hành: `native/Oes.WindowsAgent/Services/EnvironmentProbeService.cs`. Windows Agent so khớp tên process không phân biệt chữ hoa/thường. Tên bên dưới không bao gồm đuôi `.exe`.

## Điều khiển từ xa và phiên từ xa — mức nghiêm trọng

`teamviewer`, `teamviewer_service`, `anydesk`, `ultraviewer`, `ultraviewer_desktop`, `ultraviewer_service`, `rustdesk`, `parsec`, `parsecd`, `ammyy`, `vncviewer`, `tvnserver`, `radmin`, `screenconnect.clientservice`, `remoting_host`, `mstsc`.

Windows Agent cũng báo `rdp-session` khi phát hiện máy đang chạy trong Remote Desktop Session.

## Máy ảo — mức nghiêm trọng

Process: `vboxservice`, `vboxtray`, `vmtoolsd`, `vmwaretray`, `vmwareuser`, `vmacthlp`, `qemu-ga`, `xenservice`, `prl_tools`.

SMBIOS/hệ thống: `VMware`, `VirtualBox`, `VBOX`, `QEMU`, `KVM`, `Xen`, `Parallels`, `Virtual Machine`.

## Ghi màn hình, liên lạc, trình duyệt và công cụ AI — vi phạm

- Ghi/chụp màn hình: `obs64`, `obs32`, `obs`, `bandicam`, `camtasia`, `sharex`, `snagit32`, `snagiteditor`, `greenshot`, `lightshot`, `loom`, `screenclippinghost`.
- Nhắn tin/họp: `discord`, `zalo`, `telegram`, `whatsapp`, `zoom`, `teams`, `ms-teams`, `skype`, `slack`.
- Trình duyệt: `chrome`, `msedge`, `firefox`, `brave`, `opera`.
- Công cụ AI: `chatgpt`, `copilot`, `claude`.
- Điều khiển/VNC bổ sung: `vncserver`.

## Thiết bị âm thanh ảo — vi phạm

Tên thiết bị capture có chứa một trong các token: `vb-audio`, `vb-cable`, `voicemeeter`, `virtual audio`, `obs virtual`, `cable output`, `cable input`.

## Tín hiệu môi trường khác

- Nhiều màn hình: vi phạm khi số màn hình lớn hơn 1, trừ khi Cán bộ Khảo thí bật ngoại lệ cho đúng ca thi.
- Windows Agent mất kết nối: Kiosk xử lý fail-closed trong giờ thi.
- Thoát toàn màn hình, mất tiêu điểm, tổ hợp phím bị cấm và thao tác clipboard được ghi nhận riêng.

## Quy tắc vận hành

- Danh sách phải được review khi thêm phần mềm phòng lab hoặc thay đổi bộ cài Windows.
- Không tự động kết luận gian lận chỉ từ một tên process; hệ thống gửi bằng chứng cho giám thị/cán bộ khảo thí và áp dụng chính sách khóa đã cấu hình.
- Ngoại lệ nhiều màn hình là theo ca thi, mặc định tắt, và không làm vô hiệu hóa các tín hiệu máy ảo, điều khiển từ xa hoặc process bị cấm.
