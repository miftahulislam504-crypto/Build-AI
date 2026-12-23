import 'package:build_ai/features/orders/domain/order.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> orderJson({
  String status = 'pending',
  String source = 'messenger',
  int orderNo = 12,
  List<Map<String, dynamic>>? lines,
}) {
  return <String, dynamic>{
    'id': 'o1',
    'shop_id': 's1',
    'order_no': orderNo,
    'conversation_id': source == 'manual' ? null : 'c1',
    'customer_id': 'cu1',
    'customer_name': 'Rahim Uddin',
    'customer_phone': '+8801712345678',
    'customer_address': 'House 4, Mirpur 10, Dhaka',
    'extra': <String, dynamic>{'size': 'M'},
    'lines': lines ??
        <Map<String, dynamic>>[
          <String, dynamic>{'item_id': 'i1', 'name': 'Cotton Panjabi', 'variant': 'M', 'quantity': 2, 'unit_price': 1450},
          <String, dynamic>{'item_id': null, 'name': 'Gift wrap', 'variant': null, 'quantity': 1, 'unit_price': 50.5},
        ],
    'subtotal': 2950.5,
    'delivery_charge': 60,
    'discount': 100,
    'total': 2910.5,
    'source': source,
    'status': status,
    'review_reason': null,
    'note': 'Call before delivery',
    'created_at': '2026-11-20T04:30:00Z',
  };
}

void main() {
  group('Order.fromJson', () {
    test('reads every field of a row, including lines and extra fields', () {
      final order = Order.fromJson(orderJson());
      expect(order.orderNo, 12);
      expect(order.displayName, 'Rahim Uddin');
      expect(order.lines, hasLength(2));
      expect(order.lines.first.label, 'Cotton Panjabi (M)');
      expect(order.lines.first.lineTotal, 2900);
      expect(order.lines.last.itemId, isNull);
      expect(order.lines.last.label, 'Gift wrap');
      expect(order.itemCount, 3);
      expect(order.extra, <String, String>{'size': 'M'});
      expect(order.total, 2910.5);
      expect(order.discount, 100);
      expect(order.hasChat, isTrue);
      expect(order.sourceLabel, 'Messenger');
    });

    test('an order from the test chat is marked as a test', () {
      final order = Order.fromJson(orderJson(source: 'playground'));
      expect(order.isTest, isTrue);
      expect(order.sourceLabel, 'Test chat');
      expect(Order.fromJson(orderJson()).isTest, isFalse);
    });

    test('a manual order has no chat', () {
      final order = Order.fromJson(orderJson(source: 'manual'));
      expect(order.hasChat, isFalse);
      expect(order.isManual, isTrue);
      expect(order.sourceLabel, 'Manual');
    });

    test('missing optional values do not break reading', () {
      final order = Order.fromJson(<String, dynamic>{
        'id': 'o2',
        'shop_id': 's1',
        'status': 'needs_review',
        'source': 'whatsapp',
      });
      expect(order.lines, isEmpty);
      expect(order.extra, isEmpty);
      expect(order.total, 0);
      expect(order.displayName, 'Customer');
    });

    test('displayName falls back to the phone number', () {
      final json = orderJson()..['customer_name'] = '  ';
      expect(Order.fromJson(json).displayName, '+8801712345678');
    });
  });

  group('OrderLine.toJson', () {
    test('is the shape create_manual_order reads', () {
      const line = OrderLine(itemId: 'i1', name: 'Cotton Panjabi', variant: 'M', quantity: 2, unitPrice: 1450);
      expect(line.toJson(), <String, dynamic>{
        'item_id': 'i1',
        'name': 'Cotton Panjabi',
        'variant': 'M',
        'quantity': 2,
        'unit_price': 1450.0,
      });
    });

    test('copyWith changes only what is given', () {
      const line = OrderLine(name: 'Gift wrap', quantity: 1, unitPrice: 50);
      final changed = line.copyWith(quantity: 3);
      expect(changed.quantity, 3);
      expect(changed.unitPrice, 50);
      expect(changed.name, 'Gift wrap');
    });
  });

  group('search', () {
    final order = Order.fromJson(orderJson());

    test('finds by order number, with or without #', () {
      expect(order.matchesSearch('12'), isTrue);
      expect(order.matchesSearch('#12'), isTrue);
      expect(order.matchesSearch('13'), isFalse);
    });

    test('finds by name, phone and address, ignoring case', () {
      expect(order.matchesSearch('rahim'), isTrue);
      expect(order.matchesSearch('01712345678'), isTrue, reason: 'typed the local way, stored as +88...');
      expect(order.matchesSearch('1712345678'), isTrue);
      expect(order.matchesSearch('01812345678'), isFalse);
      expect(order.matchesSearch('mirpur'), isTrue);
      expect(order.matchesSearch('uttara'), isFalse);
    });

    test('an empty search matches everything', () {
      expect(order.matchesSearch('  '), isTrue);
    });
  });

  group('status flow', () {
    test('review: approve first, reject second', () {
      final actions = OrderStatus.actions(OrderStatus.needsReview);
      expect(actions.map((a) => a.status), <String>['pending', 'cancelled']);
      expect(actions.last.destructive, isTrue);
      expect(actions.first.destructive, isFalse);
    });

    test('pending: confirm first, cancel second', () {
      final actions = OrderStatus.actions(OrderStatus.pending);
      expect(actions.map((a) => a.status), <String>['confirmed', 'cancelled']);
    });

    test('final statuses have no actions', () {
      expect(OrderStatus.actions(OrderStatus.cancelled), isEmpty);
      expect(OrderStatus.actions(OrderStatus.returned), isEmpty);
      expect(OrderStatus.isFinal(OrderStatus.cancelled), isTrue);
      expect(OrderStatus.isFinal(OrderStatus.delivered), isFalse);
    });

    test('a delivered order can only be returned', () {
      expect(OrderStatus.actions(OrderStatus.delivered).map((a) => a.status), <String>['returned']);
    });

    test('no status offers a move to itself or back to an earlier step', () {
      const order = <String>[
        'needs_review', 'pending', 'confirmed', 'booked', 'in_transit', 'delivered',
      ];
      for (final status in OrderStatus.all) {
        for (final action in OrderStatus.actions(status)) {
          expect(action.status, isNot(status));
          final from = order.indexOf(status);
          final to = order.indexOf(action.status);
          if (from != -1 && to != -1) expect(to, greaterThan(from), reason: '$status -> ${action.status}');
        }
      }
    });

    test('every status has a readable label', () {
      for (final status in OrderStatus.all) {
        expect(OrderStatus.label(status), isNot(status), reason: status);
      }
    });

    test('only confirmed and later count as sales', () {
      expect(OrderStatus.countsAsSale('pending'), isFalse);
      expect(OrderStatus.countsAsSale('needs_review'), isFalse);
      expect(OrderStatus.countsAsSale('confirmed'), isTrue);
      expect(OrderStatus.countsAsSale('delivered'), isTrue);
      expect(OrderStatus.countsAsSale('cancelled'), isFalse);
      expect(OrderStatus.countsAsSale('returned'), isFalse);
    });

    test('the stock note only appears when stock actually moves', () {
      expect(OrderStatus.stockNote('pending', 'confirmed'), isNotNull);
      expect(OrderStatus.stockNote('confirmed', 'cancelled'), isNotNull);
      expect(OrderStatus.stockNote('delivered', 'returned'), isNotNull);
      expect(OrderStatus.stockNote('pending', 'cancelled'), isNull, reason: 'no stock was taken yet');
      expect(OrderStatus.stockNote('needs_review', 'cancelled'), isNull);
    });

    test('cancelling an order that is in transit is only a request, and the note says the stock stays out', () {
      expect(OrderStatus.isCancelRequest('in_transit', 'cancelled'), isTrue);
      expect(OrderStatus.isCancelRequest('confirmed', 'cancelled'), isFalse);
      expect(OrderStatus.isCancelRequest('in_transit', 'returned'), isFalse);
      expect(OrderStatus.stockNote('in_transit', 'cancelled'), contains('stays taken'));
      expect(OrderStatus.stockNote('in_transit', 'returned'), contains('goes back'));
    });

    test('the button on an order in transit is worded as a request', () {
      final cancel = OrderStatus.actions('in_transit').firstWhere((a) => a.status == 'cancelled');
      expect(cancel.label, 'Request cancel');
      expect(cancel.destructive, isTrue);
    });
  });

  group('cancel request', () {
    test('an order in transit with a request is flagged, and is not flagged without one', () {
      final json = orderJson(status: 'in_transit');
      expect(Order.fromJson(json).cancelRequested, isFalse);
      json['cancel_requested_at'] = '2026-12-19T05:00:00Z';
      final order = Order.fromJson(json);
      expect(order.cancelRequestedAt, isNotNull);
      expect(order.cancelRequested, isTrue);
    });

    test('a request on an order that is no longer in transit is not shown', () {
      final json = orderJson(status: 'delivered');
      json['cancel_requested_at'] = '2026-12-19T05:00:00Z';
      expect(Order.fromJson(json).cancelRequested, isFalse);
    });
  });

  group('filters', () {
    test('every status is in exactly one group other than All', () {
      for (final status in OrderStatus.all) {
        final groups = OrderFilter.options.where((f) => f != OrderFilter.all && f.matches(status));
        expect(groups, hasLength(1), reason: status);
      }
    });

    test('All matches everything', () {
      for (final status in OrderStatus.all) {
        expect(OrderFilter.all.matches(status), isTrue);
      }
    });

    test('byId falls back to All', () {
      expect(OrderFilter.byId('review'), OrderFilter.review);
      expect(OrderFilter.byId('nope'), OrderFilter.all);
    });
  });

  group('MessageOutcome', () {
    test('sent is the only success', () {
      expect(const MessageOutcome(status: 'sent').isSent, isTrue);
      expect(const MessageOutcome(status: 'expired').isSent, isFalse);
    });

    test('problems are written for the owner and carry the phone to call', () {
      expect(
        const MessageOutcome(status: 'expired', phone: '+8801712345678').problemText,
        contains('+8801712345678'),
      );
      expect(const MessageOutcome(status: 'no_chat', phone: '+8801712345678').problemText, contains('Call'));
      expect(const MessageOutcome(status: 'invalid', reason: 'Write a message first.').problemText, 'Write a message first.');
      expect(const MessageOutcome(status: 'error').problemText, contains('Try again'));
    });

    test('fromJson reads the server answer', () {
      final outcome = MessageOutcome.fromJson(<String, dynamic>{'status': 'expired', 'phone': '+8801712345678'});
      expect(outcome.status, 'expired');
      expect(outcome.phone, '+8801712345678');
    });
  });

  group('OrderEvent', () {
    test('titles', () {
      OrderEvent event(String kind, {String? to}) => OrderEvent(
            id: 'e',
            kind: kind,
            fromStatus: null,
            toStatus: to,
            note: null,
            createdAt: DateTime.utc(2026, 11, 20),
          );
      expect(event('created').title, 'Order created');
      expect(event('status', to: 'confirmed').title, 'Confirmed');
      expect(event('edited').title, 'Order edited');
      expect(event('message').title, 'You wrote to the customer');
    });
  });
}
