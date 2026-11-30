import 'package:build_ai/features/orders/domain/order.dart';
import 'package:build_ai/features/orders/invoice/invoice_data.dart';
import 'package:build_ai/features/orders/invoice/invoice_layout.dart';
import 'package:build_ai/features/shop/domain/shop.dart';
import 'package:flutter_test/flutter_test.dart';

Shop shop({String language = 'bn', String? phone = '01711111111', String? address = 'Dhanmondi, Dhaka'}) {
  return Shop(
    id: 's1',
    name: 'Rahim Fashion',
    businessType: 'clothing',
    timezone: 'Asia/Dhaka',
    replyLanguage: language,
    orderFields: const <String>['name', 'phone', 'address'],
    deliveryCharge: 60,
    paymentMethods: const <String>['cod'],
    officeOpen: null,
    officeClose: null,
    planId: 'starter',
    aiState: 'active',
    contactPhone: phone,
    address: address,
  );
}

Order order({String? note = 'Call before delivery', String? name = 'Sumi'}) {
  return Order(
    id: 'o1',
    shopId: 's1',
    orderNo: 12,
    conversationId: null,
    customerId: null,
    customerName: name,
    customerPhone: '+8801912345678',
    customerAddress: 'Uttara, Dhaka',
    extra: const <String, String>{},
    lines: const <OrderLine>[
      OrderLine(name: 'Cotton Panjabi', variant: 'M', quantity: 2, unitPrice: 1450),
    ],
    subtotal: 2900,
    deliveryCharge: 60,
    discount: 100,
    total: 2860,
    source: 'manual',
    status: 'confirmed',
    reviewReason: null,
    note: note,
    // 18:30 UTC on 20 Nov is 00:30 on 21 Nov in Dhaka (UTC+6).
    createdAt: DateTime.utc(2026, 11, 20, 18, 30),
  );
}

void main() {
  group('InvoiceData.from', () {
    test('copies the order and the shop', () {
      final data = InvoiceData.from(order(), shop());
      expect(data.shopName, 'Rahim Fashion');
      expect(data.shopPhone, '01711111111');
      expect(data.shopAddress, 'Dhanmondi, Dhaka');
      expect(data.orderNo, 12);
      expect(data.fileName, 'invoice-12.pdf');
      expect(data.customerName, 'Sumi');
      expect(data.total, 2860);
      expect(data.discount, 100);
      expect(data.lines, hasLength(1));
    });

    test('the date is the Asia/Dhaka day: 18:30 UTC is already the next morning in Dhaka', () {
      expect(InvoiceData.from(order(), shop()).dateLabel, '21 Nov 2026');
    });

    test('empty contact details and notes become null, not blank lines', () {
      final data = InvoiceData.from(order(note: '  ', name: ''), shop(phone: ' ', address: null));
      expect(data.shopPhone, isNull);
      expect(data.shopAddress, isNull);
      expect(data.note, isNull);
      expect(data.customerName, isNull);
    });
  });

  group('InvoiceLabels', () {
    test('follow the shop language', () {
      expect(InvoiceData.from(order(), shop(language: 'en')).labels.invoice, 'INVOICE');
      expect(InvoiceData.from(order(), shop(language: 'bn')).labels.item, InvoiceLabels.bengali.item);
      final both = InvoiceData.from(order(), shop(language: 'both')).labels;
      expect(both.item, 'Item / ${InvoiceLabels.bengali.item}');
      expect(both.total, 'Total / ${InvoiceLabels.bengali.total}');
    });

    test('every label has text in every language', () {
      for (final labels in <InvoiceLabels>[InvoiceLabels.english, InvoiceLabels.bengali, InvoiceLabels.both()]) {
        for (final text in <String>[
          labels.invoice, labels.number, labels.date, labels.billTo, labels.item, labels.qty,
          labels.price, labels.amount, labels.subtotal, labels.delivery, labels.discount,
          labels.total, labels.note, labels.thanks, labels.page,
        ]) {
          expect(text.trim(), isNotEmpty);
        }
      }
    });
  });

  group('planInvoicePages', () {
    test('a short invoice is one page and the totals fit under the rows', () {
      final plan = planInvoicePages(
        <double>[30, 30, 30],
        firstPageSpace: 400,
        otherPageSpace: 600,
        tailHeight: 150,
      );
      expect(plan.pages, <List<int>>[
        <int>[0, 1, 2],
      ]);
      expect(plan.tailOnOwnPage, isFalse);
      expect(plan.pageCount, 1);
    });

    test('rows that do not fit continue on the next page', () {
      final plan = planInvoicePages(
        List<double>.filled(10, 100),
        firstPageSpace: 350,
        otherPageSpace: 500,
        tailHeight: 100,
      );
      expect(plan.pages[0], <int>[0, 1, 2]);
      expect(plan.pages[1], <int>[3, 4, 5, 6, 7]);
      expect(plan.pages[2], <int>[8, 9]);
      expect(plan.tailOnOwnPage, isFalse);
    });

    test('totals that do not fit under the last row get their own page', () {
      final plan = planInvoicePages(
        <double>[100, 100, 100],
        firstPageSpace: 330,
        otherPageSpace: 500,
        tailHeight: 100,
      );
      expect(plan.pages, hasLength(1));
      expect(plan.tailOnOwnPage, isTrue);
      expect(plan.pageCount, 2);
    });

    test('no rows still makes one page', () {
      final plan = planInvoicePages(const <double>[], firstPageSpace: 400, otherPageSpace: 600, tailHeight: 100);
      expect(plan.pages, hasLength(1));
      expect(plan.pages.first, isEmpty);
      expect(plan.pageCount, 1);
    });

    test('a row taller than a page still gets a page and the planning ends', () {
      final plan = planInvoicePages(
        <double>[900, 50],
        firstPageSpace: 300,
        otherPageSpace: 500,
        tailHeight: 100,
      );
      expect(plan.pages[0], <int>[0]);
      expect(plan.pages[1], <int>[1]);
    });

    test('every row is on exactly one page, in order', () {
      final heights = <double>[for (var i = 0; i < 57; i++) 20.0 + (i % 7) * 9];
      final plan = planInvoicePages(heights, firstPageSpace: 330, otherPageSpace: 640, tailHeight: 160);
      final flat = plan.pages.expand((p) => p).toList();
      expect(flat, List<int>.generate(57, (i) => i));
    });
  });
}
