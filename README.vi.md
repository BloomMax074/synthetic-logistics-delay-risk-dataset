# Dữ liệu mô phỏng phục vụ dự đoán rủi ro giao hàng trễ trong hệ thống hợp đồng logistics trên blockchain

**Phiên bản 1.0** · [English](README.md) · [Tài liệu mô tả bằng tiếng Anh (PDF)](dataset_description.pdf) · [Từ điển dữ liệu Anh – Việt](data_dictionary.csv)

Tại một thời điểm trong quá trình vận chuyển, xác suất hợp đồng hoàn tất sau hạn giao là bao nhiêu? Để nghiên cứu câu hỏi này, bộ dữ liệu lưu **316.482 lần quan sát của 30.000 hợp đồng mô phỏng**. Mỗi lần quan sát mô tả những gì hệ thống đã biết tại thời điểm dự đoán. Các dòng thuộc cùng một hợp đồng có chung nhãn kết quả cuối cùng.

## Chọn tệp dữ liệu

Tệp có giá trị khởi tạo ngẫu nhiên (seed) `20261113` dùng cho thí nghiệm gốc, từ đó chọn mô hình triển khai. Bốn tệp còn lại phục vụ bốn lần huấn luyện và đánh giá lặp lại để khảo sát độ ổn định của kết quả khi thay đổi seed. **Chạy riêng từng tệp** để tái lập phép so sánh trong nghiên cứu.

| Tệp CSV theo seed | Vai trò | Hợp đồng | Lần quan sát | Hợp đồng trễ |
|---|---|---:|---:|---:|
| [20261113](data/dataset_20261113.csv) | Thí nghiệm gốc | 6.000 | 63.132 | 3.576 |
| [26000001](data/dataset_26000001.csv) | Lặp lại lần 1 | 6.000 | 63.613 | 3.567 |
| [26000002](data/dataset_26000002.csv) | Lặp lại lần 2 | 6.000 | 63.531 | 3.507 |
| [26000003](data/dataset_26000003.csv) | Lặp lại lần 3 | 6.000 | 63.094 | 3.484 |
| [26000004](data/dataset_26000004.csv) | Lặp lại lần 4 | 6.000 | 63.112 | 3.592 |
| **Tổng** | | **30.000** | **316.482** | **17.726** |

[Cấu hình sinh dữ liệu](metadata/generation_protocol.json) ghi lại cách chọn seed, tham số và các khoảng thời gian mô phỏng. [Chương trình mô phỏng](scripts/simulator.mjs) xác định hạn giao từ thời gian vận chuyển và xử lý dự kiến, sau đó mô phỏng quá trình thực hiện, thời gian chờ, gián đoạn và cập nhật vị trí. Các phương thức gồm đường bộ, đường biển, đường hàng không, đường sắt và vận tải đa phương thức.

**Phạm vi áp dụng.** Mọi hợp đồng mô phỏng đều hoàn tất. Gói dữ liệu không chứa nhật ký của 50 hợp đồng thử nghiệm trên Sepolia, đơn hàng của khách hàng hay giao dịch thực tế trên blockchain. Cả năm lần sinh sử dụng chung giả định mô phỏng. Kết quả chưa đủ để kết luận về độ chính xác trên đơn hàng thương mại, hiệu quả của việc can thiệp sau cảnh báo hoặc chi phí cảnh báo sai.

## Đọc một dòng dữ liệu

Mỗi tệp CSV dùng mã hóa UTF-8, dấu phẩy phân tách các trường và có 26 cột.

- Cặp `contract_id` và `as_of` xác định một lần quan sát. Mã hợp đồng được tạo bằng hàm băm và có dạng địa chỉ blockchain. Thời gian dùng múi giờ UTC. Lần quan sát đầu tiên diễn ra khi bắt đầu vận chuyển. Khoảng cách giữa hai lần quan sát bằng 1/8 thời gian vận chuyển cam kết, tối thiểu 15 phút và tối đa 6 giờ. Mọi quan sát đều diễn ra trước cả thời điểm hoàn tất và hạn giao.
- `label` bằng 1 khi hợp đồng hoàn tất sau hạn giao, bằng 0 khi hoàn tất trước hoặc đúng hạn. Để tính tỷ lệ trễ, chỉ đếm mỗi hợp đồng một lần.
- `order_weight` bằng nghịch đảo số lần quan sát của hợp đồng. Ví dụ, mỗi dòng của một hợp đồng có 10 lần quan sát mang trọng số 0,1. Số lần quan sát phụ thuộc vào diễn biến tương lai nên chỉ dùng cột này để tính trọng số. Đưa cột này vào mô hình sẽ làm rò rỉ thông tin.
- `split` và `validation_role` xác định vai trò của dữ liệu. Giữ nguyên cách chia có sẵn để các dòng của cùng một hợp đồng luôn thuộc cùng một tập.
- 20 cột còn lại gồm 17 đặc trưng số và 3 đặc trưng phân loại. Ô trống ở cột số biểu thị thông tin còn thiếu. `none` và `no_update` là các giá trị phân loại có ý nghĩa riêng. Xem [thống kê từng cột](metadata/column_profile.csv) và [mã tính đặc trưng](scripts/features.mjs).

### Phân chia theo thời gian

| `split` | `validation_role` | Hợp đồng mỗi tệp | Mục đích |
|---|---|---:|---|
| train | | 3.600 | Ước lượng tham số tiền xử lý và huấn luyện các mô hình |
| validation | selection | 600 | Chọn cấu hình cho từng họ mô hình |
| validation | calibration_fit | 300 | Ước lượng hàm hiệu chỉnh xác suất sigmoid |
| validation | calibration_check | 300 | Quyết định có hiệu chỉnh hay không và chọn họ mô hình |
| test | | 1.200 | Đánh giá sau khi đã cố định các lựa chọn |

[Bảng phân bố dữ liệu](metadata/split_counts.csv) cho biết số hợp đồng, số lần quan sát, số hợp đồng trễ và mốc quan sát đầu tiên, cuối cùng theo từng seed. Trong bảng này, ba phần của tập xác thực được ghi theo tên vai trò.

## Tái lập thí nghiệm

Mở cửa sổ dòng lệnh tại thư mục chứa tệp hướng dẫn này. Môi trường tham chiếu dùng Python 3.11.0. Lệnh kiểm tra đầu tiên chỉ dùng thư viện chuẩn của Python.

```sh
python scripts/verify_dataset.py
```

Chương trình đối chiếu [mã SHA-256](metadata/checksums.sha256), cấu trúc cột, số lượng bản ghi, phân vùng, thứ tự thời gian, tính nhất quán của nhãn và trọng số. Việc lưu lại CSV bằng phần mềm bảng tính hoặc thay đổi ký tự xuống dòng có thể làm thay đổi mã SHA-256.

Để huấn luyện, tạo môi trường riêng bằng `python -m venv .venv`. Kích hoạt bằng `.\.venv\Scripts\Activate.ps1` trong PowerShell hoặc `source .venv/bin/activate` trong Bash. Sau đó chạy lần lượt các lệnh sau.

```sh
python -m pip install -r requirements.txt
python scripts/train_models.py
python scripts/evaluate_models.py
```

Mặc định, chương trình huấn luyện và đánh giá riêng trên cả năm bộ dữ liệu. Nếu chỉ muốn tái lập thí nghiệm gốc, dùng cùng seed và tên lần chạy trong hai lệnh dưới đây.

```sh
python scripts/train_models.py --seed 20261113 --run original
python scripts/evaluate_models.py --seed 20261113 --run original
```

Chương trình lưu quyết định chọn mô hình (`decisions.json`) và dự đoán trên tập kiểm thử (`test_predictions.csv`) cho từng seed trong `.work/<tên_lần_chạy>/`. Tên mặc định là `reproduction`. Khi huấn luyện lại, chọn tên mới bằng `--run` để giữ kết quả trước đó. Bước đánh giá lưu bảng chỉ số và so sánh với kết quả tham chiếu, với sai số tuyệt đối cho phép là `0,000001`. Các lệnh này không cập nhật mô hình đang triển khai.

### Sinh lại CSV nếu cần

Có thể dùng ngay các tệp đã cung cấp để huấn luyện. Để kiểm chứng quy trình sinh dữ liệu, dùng Node.js 22.21.0. Không cần cài gói npm, kết nối ví hay cơ sở dữ liệu. Lệnh đầu sinh lại cả năm bộ trong bộ nhớ và đối chiếu mã SHA-256. Lệnh sau ghi thêm một bản của bộ gốc vào `.work/regenerated/` và dừng nếu tệp đã tồn tại.

```sh
node scripts/generate_dataset.mjs
node scripts/generate_dataset.mjs 20261113 --write
```

## Kết quả tham chiếu

[Cấu hình huấn luyện](metadata/training_protocol.json) liệt kê các đặc trưng, cách tiền xử lý, chín cấu hình của ba họ mô hình và năm phương pháp đối chứng. Khi huấn luyện, trọng số được chuẩn hóa để có trung bình bằng 1. Trong mỗi họ, cấu hình có Average Precision (AP) có trọng số cao nhất trên `selection` được chọn. Chỉ áp dụng hiệu chỉnh sigmoid nếu điểm Brier giảm trên `calibration_check`. Họ mô hình có AP cao nhất trên phần này được chọn trước khi đánh giá trên tập kiểm thử.

HGB được chọn ở cả năm lần chạy. Hệ thống sử dụng mô hình HGB từ lần chạy gốc với xác suất chưa qua hiệu chỉnh sigmoid. Quy tắc phát cảnh báo là **điểm dự đoán ≥ 0,65**. Tập kiểm thử gốc được đánh giá lại ở ngưỡng này. Ngưỡng đã được cố định trước bốn lần chạy bổ sung.

| Mô hình | ROC AUC | AP | Brier | F1 ở ngưỡng 0,65 |
|---|---:|---:|---:|---:|
| Hồi quy logistic (LR) | 0,7683 ± 0,0072 | 0,8106 ± 0,0098 | 0,1906 ± 0,0024 | 0,6988 ± 0,0128 |
| Rừng ngẫu nhiên (RF) | 0,8146 ± 0,0062 | 0,8514 ± 0,0050 | 0,1721 ± 0,0027 | 0,7134 ± 0,0206 |
| HistGradientBoosting (HGB) | 0,8427 ± 0,0044 | 0,8822 ± 0,0052 | 0,1579 ± 0,0023 | 0,7401 ± 0,0087 |

Bảng trình bày trung bình ± độ lệch chuẩn mẫu của năm kết quả kiểm thử. ROC AUC và AP đánh giá khả năng xếp hạng rủi ro. Điểm Brier càng thấp thì sai số bình phương trung bình của xác suất dự đoán càng nhỏ. F1 phụ thuộc ngưỡng phân loại. Mỗi hợp đồng đóng góp tổng trọng số bằng 1 nên các ô trong ma trận nhầm lẫn có thể là số thập phân. Các chỉ số này đánh giá dự đoán tại nhiều thời điểm, chưa cho biết cảnh báo đầu tiên xuất hiện sớm bao lâu.

Trên tập kiểm thử gốc, HGB đạt AP 0,8858 và F1 0,7455. Phương pháp luôn dự đoán trễ đạt F1 0,7461 nhưng cảnh báo sai toàn bộ hợp đồng đúng hạn. Vì vậy cần đọc F1 cùng với tỷ lệ cảnh báo đúng trong số cảnh báo phát ra (precision), tỷ lệ phát hiện trường hợp trễ (recall) và tỷ lệ cảnh báo sai trên nhóm đúng hạn (FPR).

- [Bảng chọn mô hình](results/selection.csv) ghi 15 quyết định. Các điểm Brier và `check_ap` được tính trên `calibration_check`.
- [Bảng kiểm thử](results/test_metrics.csv) ghi kết quả của tám phương pháp trên từng seed. Brier và sai số hiệu chỉnh kỳ vọng (ECE, 10 khoảng có độ rộng bằng nhau) chỉ áp dụng cho dự đoán xác suất. Precision để trống khi không có cảnh báo.
- [Bảng tổng hợp](results/summary.csv) ghi trung bình, độ lệch chuẩn mẫu, giá trị nhỏ nhất và lớn nhất của từng chỉ số xác định được qua năm lần chạy.

## Trích dẫn và quyền tác giả

> *Synthetic Logistics Contract Dataset for Late Delivery Risk Prediction in Blockchain-Based Systems*. Phiên bản 1.0 [Bộ dữ liệu].

Khi trích dẫn, thêm đường dẫn cố định tới đúng phiên bản mã nguồn (commit) đã sử dụng trên GitHub. Nếu chỉ báo cáo một lần thí nghiệm, ghi rõ seed tương ứng.

Bảo lưu quyền tác giả đối với phần biên soạn dữ liệu, tài liệu và mã nguồn. Chưa cấp giấy phép mở. Xem [thông báo về quyền sử dụng](LICENSE).
