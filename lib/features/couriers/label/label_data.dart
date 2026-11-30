import 'package:build_ai/core/utils/number_parse.dart';
import 'package:build_ai/features/couriers/domain/courier.dart';
import 'package:build_ai/features/orders/domain/order.dart';

/// Everything printed on a parcel label. Built from the order, which already holds what the courier
/// answered, so a label can be printed again at any time without asking the courier.
class ParcelLabelData {
  const ParcelLabelData({
    required this.shopName,
    required this.courierName,
    required this.trackingCode,
    required this.orderNo,
    required this.customerName,
    required this.customerPhone,
    required this.customerAddress,
    required this.cod,
    required this.itemsText,
    required this.weightGrams,
  });

  factory ParcelLabelData.fromOrder(Order order, {required String shopName}) {
    final code = order.parcelCode;
    final provider = order.courierProvider;
    if (code == null || provider == null) {
      throw StateError('The order has no parcel.');
    }
    return ParcelLabelData(
      shopName: shopName,
      courierName: CourierDirectory.nameOf(provider),
      trackingCode: code,
      orderNo: order.orderNo,
      customerName: order.customerName?.trim() ?? '',
      customerPhone: order.customerPhone?.trim() ?? '',
      customerAddress: order.customerAddress?.trim() ?? '',
      cod: order.courierCod,
      itemsText: order.lines.map((l) => '${l.quantity} x ${l.label}').join(', '),
      weightGrams: order.courierWeightGrams,
    );
  }

  final String shopName;
  final String courierName;
  final String trackingCode;
  final int orderNo;
  final String customerName;
  final String customerPhone;
  final String customerAddress;

  /// Cash to collect. Null when unknown.
  final double? cod;
  final String itemsText;
  final int? weightGrams;

  /// What a scan of the QR code gives: the tracking code.
  String get qrText => trackingCode;

  String get fileName => 'label-order-$orderNo.pdf';

  /// The line the rider reads first.
  String get codLine {
    final value = cod;
    if (value == null) return '';
    return value > 0 ? 'Collect ${formatTaka(value)}' : 'Paid. Collect nothing';
  }

  /// "0.5 kg", "1.2 kg".
  String get weightLine {
    final grams = weightGrams;
    if (grams == null) return '';
    final kg = grams / 1000;
    return 'Weight ${kg == kg.roundToDouble() ? kg.toInt().toString() : kg.toStringAsFixed(1)} kg';
  }
}
