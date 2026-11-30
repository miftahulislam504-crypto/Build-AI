/// Business types offered in onboarding, with the order fields the AI asks for.
class BusinessType {
  const BusinessType({
    required this.id,
    required this.label,
    required this.orderFields,
  });

  final String id;
  final String label;

  /// Keys from [OrderFieldLabels]. The AI collects these before it saves an order.
  final List<String> orderFields;
}

class BusinessTypes {
  const BusinessTypes._();

  static const List<String> _basic = <String>['name', 'phone', 'address'];

  static const List<BusinessType> all = <BusinessType>[
    BusinessType(
      id: 'fashion',
      label: 'Fashion and clothing',
      orderFields: <String>['name', 'phone', 'address', 'size', 'color'],
    ),
    BusinessType(id: 'electronics', label: 'Electronics', orderFields: _basic),
    BusinessType(id: 'food', label: 'Food', orderFields: _basic),
    BusinessType(id: 'beauty', label: 'Beauty', orderFields: _basic),
    BusinessType(id: 'home', label: 'Home and living', orderFields: _basic),
    BusinessType(id: 'grocery', label: 'Grocery', orderFields: _basic),
    BusinessType(id: 'kids', label: 'Kids', orderFields: _basic),
    BusinessType(id: 'health', label: 'Health', orderFields: _basic),
    BusinessType(id: 'gifts', label: 'Gifts and accessories', orderFields: _basic),
    BusinessType(
      id: 'services',
      label: 'Services',
      orderFields: <String>['name', 'phone', 'date', 'time'],
    ),
    BusinessType(id: 'other', label: 'Other', orderFields: _basic),
  ];

  static BusinessType byId(String? id) {
    return all.firstWhere((t) => t.id == id, orElse: () => all.last);
  }
}

class OrderFieldLabels {
  const OrderFieldLabels._();

  static const Map<String, String> labels = <String, String>{
    'name': 'Name',
    'phone': 'Phone',
    'address': 'Address',
    'size': 'Size',
    'color': 'Color',
    'date': 'Date',
    'time': 'Time',
  };
}

class ReplyLanguages {
  const ReplyLanguages._();

  static const List<String> ids = <String>['bn', 'en', 'both'];

  static String label(String id) {
    switch (id) {
      case 'bn':
        return 'Bengali';
      case 'en':
        return 'English';
      default:
        return 'Bengali and English';
    }
  }
}

class PaymentMethods {
  const PaymentMethods._();

  static const List<String> ids = <String>['cod', 'bkash', 'nagad', 'rocket', 'bank'];

  static String label(String id) {
    switch (id) {
      case 'cod':
        return 'Cash on delivery';
      case 'bkash':
        return 'bKash';
      case 'nagad':
        return 'Nagad';
      case 'rocket':
        return 'Rocket';
      case 'bank':
        return 'Bank transfer';
      default:
        return id;
    }
  }
}
