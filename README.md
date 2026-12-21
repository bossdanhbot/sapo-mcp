# sapo-mcp

MCP server **chỉ đọc** cho cửa hàng Sapo (`*.mysapo.net`). Cho trợ lý AI (Claude Code, Claude Desktop và các ứng dụng hỗ trợ MCP) tra đơn hàng, doanh số, sản phẩm, tồn kho, khách hàng và đơn trả.

Không có công cụ nào tạo, sửa hay xóa dữ liệu trên Sapo.

## Công cụ

| Công cụ | Việc làm |
|---|---|
| `sapo_store_info` | Thông tin cửa hàng và danh sách kho. Dùng để kiểm tra kết nối. |
| `sapo_sales_summary` | Doanh số theo khoảng ngày: số đơn, đơn hủy, doanh thu, theo kênh bán, theo ngày, sản phẩm bán chạy. |
| `sapo_orders` | Danh sách đơn, lọc theo ngày, mã đơn, trạng thái thanh toán/giao hàng, đơn hủy, kênh bán. |
| `sapo_order` | Chi tiết một đơn: sản phẩm, giảm giá, vận chuyển, người nhận. |
| `sapo_products` | Tìm sản phẩm theo tên/SKU, kèm phân loại, giá, tồn tổng. |
| `sapo_stock` | Tồn kho một SKU theo từng kho. |
| `sapo_customers` | Tìm khách theo tên, số điện thoại, email. |
| `sapo_returns` | Đơn trả hàng theo khoảng ngày. |

Doanh thu là `total_price` của đơn không hủy: giá sau giảm giá của shop, **chưa trừ phí sàn**.

## Cài đặt

Cần Node.js 18 trở lên.

```bash
git clone https://github.com/bossdanhbot/sapo-mcp.git
cd sapo-mcp
npm install
```

### Lấy khóa Sapo

Trong Sapo Admin: **Ứng dụng → Ứng dụng riêng (Private App) → Tạo ứng dụng**. Chỉ cấp quyền **đọc** cho: đơn hàng, sản phẩm, tồn kho, khách hàng, đơn trả. Ghi lại API key và API secret.

Mỗi cửa hàng dùng khóa riêng của mình. Không dùng chung khóa giữa các máy nếu không cần.

### Khai báo với Claude Code

```bash
claude mcp add sapo \
  -e SAPO_STORE=ten-cua-hang \
  -e SAPO_API_KEY=xxxx \
  -e SAPO_API_SECRET=yyyy \
  -- node /duong/dan/toi/sapo-mcp/src/index.js
```

### Khai báo với Claude Desktop

Thêm vào `claude_desktop_config.json` (Windows: dùng `\\` trong đường dẫn):

```json
{
  "mcpServers": {
    "sapo": {
      "command": "node",
      "args": ["C:\\mcp\\sapo-mcp\\src\\index.js"],
      "env": {
        "SAPO_STORE": "ten-cua-hang",
        "SAPO_API_KEY": "xxxx",
        "SAPO_API_SECRET": "yyyy"
      }
    }
  }
}
```

## Biến môi trường

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `SAPO_STORE` | có | Phần đứng trước `.mysapo.net` |
| `SAPO_API_KEY` | có | API key của Private App |
| `SAPO_API_SECRET` | có | API secret của Private App |
| `SAPO_TZ_OFFSET_HOURS` | không | Múi giờ cửa hàng so với UTC, mặc định `7` |
| `SAPO_MAX_PAGES` | không | Số trang tối đa khi tổng hợp (250 đơn/trang), mặc định `60` |

## Giới hạn

- `sapo_sales_summary` đọc từng trang 250 đơn. Cửa hàng khoảng 1.400 đơn/ngày mất chừng 5 giây cho một ngày. Khoảng dài vượt `SAPO_MAX_PAGES` sẽ trả `truncated: true`; khi đó chia nhỏ khoảng ngày.
- Lọc theo kênh bán ở `sapo_orders` thực hiện trên trang đã đọc (Sapo không lọc kênh ở máy chủ), nên một trang có thể trả ít dòng hơn `limit`.
- Mục nào Private App chưa được cấp quyền đọc sẽ báo HTTP 403.

## Bảo mật

- Khóa chỉ nằm trong biến môi trường của máy cài. Repo không chứa khóa nào; `.env` đã nằm trong `.gitignore`.
- Kết quả có tên, số điện thoại, địa chỉ khách hàng. Chỉ cài cho người được phép xem dữ liệu đó.

## Kiểm thử

```bash
npm test
```
