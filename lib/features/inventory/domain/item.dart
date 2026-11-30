class ItemVariant {
  const ItemVariant({required this.name, this.sku, this.price, this.stock});

  final String name;
  final String? sku;
  final double? price;
  final int? stock;

  factory ItemVariant.fromJson(Map<String, dynamic> json) {
    return ItemVariant(
      name: (json['name'] as String?) ?? '',
      sku: json['sku'] as String?,
      price: (json['price'] as num?)?.toDouble(),
      stock: (json['stock'] as num?)?.toInt(),
    );
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'name': name,
      if (sku != null && sku!.isNotEmpty) 'sku': sku,
      if (price != null) 'price': price,
      if (stock != null) 'stock': stock,
    };
  }
}

class Item {
  const Item({
    required this.id,
    required this.shopId,
    required this.name,
    required this.type,
    required this.description,
    required this.category,
    required this.price,
    required this.stock,
    required this.images,
    required this.attributes,
    required this.variants,
    required this.source,
    required this.externalId,
    required this.isActive,
    required this.embeddingStatus,
  });

  final String id;
  final String shopId;
  final String name;

  /// "product" or "service".
  final String type;
  final String? description;
  final String? category;
  final double price;

  /// Null means stock is not tracked.
  final int? stock;

  /// Paths in the private item-images bucket.
  final List<String> images;
  final Map<String, dynamic> attributes;
  final List<ItemVariant> variants;
  final String source;
  final String? externalId;
  final bool isActive;
  final String embeddingStatus;

  static const String listColumns =
      'id, shop_id, name, type, category, price, stock, images, is_active, source, embedding_status';

  static const String fullColumns =
      'id, shop_id, name, type, description, category, price, stock, images, attributes, '
      'variants, source, external_id, is_active, embedding_status';

  /// Tolerant of missing fields, so rows from the search function (fewer columns) also work.
  factory Item.fromJson(Map<String, dynamic> json) {
    final rawVariants = json['variants'];
    final rawAttributes = json['attributes'];
    final rawImages = json['images'];
    return Item(
      id: json['id'] as String,
      shopId: (json['shop_id'] as String?) ?? '',
      name: (json['name'] as String?) ?? '',
      type: (json['type'] as String?) ?? 'product',
      description: json['description'] as String?,
      category: json['category'] as String?,
      price: ((json['price'] as num?) ?? 0).toDouble(),
      stock: (json['stock'] as num?)?.toInt(),
      images: rawImages is List ? rawImages.map((e) => e.toString()).toList() : const <String>[],
      attributes: rawAttributes is Map
          ? Map<String, dynamic>.from(rawAttributes)
          : const <String, dynamic>{},
      variants: rawVariants is List
          ? rawVariants
              .whereType<Map>()
              .map((v) => ItemVariant.fromJson(Map<String, dynamic>.from(v)))
              .toList()
          : const <ItemVariant>[],
      source: (json['source'] as String?) ?? 'app',
      externalId: json['external_id'] as String?,
      isActive: (json['is_active'] as bool?) ?? true,
      embeddingStatus: (json['embedding_status'] as String?) ?? 'pending',
    );
  }
}

/// What the item form sends to the database.
class ItemInput {
  const ItemInput({
    required this.name,
    required this.type,
    required this.description,
    required this.category,
    required this.price,
    required this.stock,
    required this.images,
    required this.variants,
    required this.isActive,
  });

  final String name;
  final String type;
  final String? description;
  final String? category;
  final double price;
  final int? stock;
  final List<String> images;
  final List<ItemVariant> variants;
  final bool isActive;

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'name': name.trim(),
      'type': type,
      'description': _blankToNull(description),
      'category': _blankToNull(category),
      'price': price,
      'stock': stock,
      'images': images,
      'variants': variants.map((v) => v.toJson()).toList(),
      'is_active': isActive,
    };
  }
}

String? _blankToNull(String? value) {
  final trimmed = value?.trim();
  return (trimmed == null || trimmed.isEmpty) ? null : trimmed;
}
