import 'package:build_ai/core/utils/dhaka_time.dart';
import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/shop/domain/shop.dart';

/// The words on an invoice, in the language of the shop's customers.
class InvoiceLabels {
  const InvoiceLabels({
    required this.invoice,
    required this.number,
    required this.date,
    required this.billTo,
    required this.item,
    required this.qty,
    required this.price,
    required this.amount,
    required this.subtotal,
    required this.delivery,
    required this.discount,
    required this.total,
    required this.note,
    required this.thanks,
    required this.page,
  });

  final String invoice;
  final String number;
  final String date;
  final String billTo;
  final String item;
  final String qty;
  final String price;
  final String amount;
  final String subtotal;
  final String delivery;
  final String discount;
  final String total;
  final String note;
  final String thanks;
  final String page;

  static const InvoiceLabels english = InvoiceLabels(
    invoice: 'INVOICE',
    number: 'No.',
    date: 'Date',
    billTo: 'Bill to',
    item: 'Item',
    qty: 'Qty',
    price: 'Price',
    amount: 'Amount',
    subtotal: 'Subtotal',
    delivery: 'Delivery charge',
    discount: 'Discount',
    total: 'Total',
    note: 'Note',
    thanks: 'Thank you for your order.',
    page: 'Page',
  );

  static const InvoiceLabels bengali = InvoiceLabels(
    invoice: '\u0987\u09A8\u09AD\u09AF\u09BC\u09C7\u09B8',
    number: '\u09A8\u0982',
    date: '\u09A4\u09BE\u09B0\u09BF\u0996',
    billTo: '\u0997\u09CD\u09B0\u09BE\u09B9\u0995',
    item: '\u09AA\u09A3\u09CD\u09AF',
    qty: '\u09AA\u09B0\u09BF\u09AE\u09BE\u09A3',
    price: '\u09AE\u09C2\u09B2\u09CD\u09AF',
    amount: '\u099F\u09BE\u0995\u09BE',
    subtotal: '\u09B8\u09BE\u09AC\u099F\u09CB\u099F\u09BE\u09B2',
    delivery: '\u09A1\u09C7\u09B2\u09BF\u09AD\u09BE\u09B0\u09BF \u099A\u09BE\u09B0\u09CD\u099C',
    discount: '\u099B\u09BE\u09A1\u09BC',
    total: '\u09AE\u09CB\u099F',
    note: '\u09A8\u09CB\u099F',
    thanks: '\u0986\u09AA\u09A8\u09BE\u09B0 \u0985\u09B0\u09CD\u09A1\u09BE\u09B0\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09A7\u09A8\u09CD\u09AF\u09AC\u09BE\u09A6\u0964',
    page: '\u09AA\u09C3\u09B7\u09CD\u09A0\u09BE',
  );

  /// "Item / পণ্য" for shops that talk to customers in both languages.
  static InvoiceLabels both() {
    String join(String a, String b) => '$a / $b';
    return InvoiceLabels(
      invoice: join(english.invoice, bengali.invoice),
      number: join(english.number, bengali.number),
      date: join(english.date, bengali.date),
      billTo: join(english.billTo, bengali.billTo),
      item: join(english.item, bengali.item),
      qty: join(english.qty, bengali.qty),
      price: join(english.price, bengali.price),
      amount: join(english.amount, bengali.amount),
      subtotal: join(english.subtotal, bengali.subtotal),
      delivery: join(english.delivery, bengali.delivery),
      discount: join(english.discount, bengali.discount),
      total: join(english.total, bengali.total),
      note: join(english.note, bengali.note),
      thanks: english.thanks,
      page: english.page,
    );
  }

  /// [language] is the shop's reply language: bn, en or both.
  static InvoiceLabels forLanguage(String language) {
    switch (language) {
      case 'en':
        return english;
      case 'both':
        return both();
      default:
        return bengali;
    }
  }
}

/// Everything an invoice shows, copied from the order and the shop. Pure data, so it is easy to test.
class InvoiceData {
  const InvoiceData({
    required this.shopName,
    required this.shopPhone,
    required this.shopAddress,
    required this.orderNo,
    required this.dateLabel,
    required this.customerName,
    required this.customerPhone,
    required this.customerAddress,
    required this.lines,
    required this.subtotal,
    required this.deliveryCharge,
    required this.discount,
    required this.total,
    required this.note,
    required this.labels,
  });

  final String shopName;
  final String? shopPhone;
  final String? shopAddress;
  final int orderNo;
  final String dateLabel;
  final String? customerName;
  final String? customerPhone;
  final String? customerAddress;
  final List<OrderLine> lines;
  final double subtotal;
  final double deliveryCharge;
  final double discount;
  final double total;
  final String? note;
  final InvoiceLabels labels;

  String get fileName => 'invoice-$orderNo.pdf';

  factory InvoiceData.from(Order order, Shop shop) {
    String? clean(String? v) {
      final t = v?.trim() ?? '';
      return t.isEmpty ? null : t;
    }

    return InvoiceData(
      shopName: shop.name,
      shopPhone: clean(shop.contactPhone),
      shopAddress: clean(shop.address),
      orderNo: order.orderNo,
      dateLabel: dhakaDateLabel(order.createdAt),
      customerName: clean(order.customerName),
      customerPhone: clean(order.customerPhone),
      customerAddress: clean(order.customerAddress),
      lines: order.lines,
      subtotal: order.subtotal,
      deliveryCharge: order.deliveryCharge,
      discount: order.discount,
      total: order.total,
      note: clean(order.note),
      labels: InvoiceLabels.forLanguage(shop.replyLanguage),
    );
  }
}
