import 'package:build_ai/features/content/domain/hook_validator.dart';

/// What to write. Strings are what the server expects.
abstract final class ContentKind {
  static const String shortPost = 'short_post';
  static const String fullPost = 'full_post';
  static const List<String> all = <String>[shortPost, fullPost];

  static String label(String kind) => kind == fullPost ? 'Full post' : 'Short post';
}

abstract final class ContentLanguage {
  static const String bn = 'bn';
  static const String en = 'en';
  static const String both = 'both';
  static const List<String> all = <String>[bn, en, both];

  static String label(String language) => switch (language) {
        bn => 'Bengali',
        en => 'English',
        _ => 'Bengali and English',
      };
}

/// Where the facts about the product come from.
abstract final class ContentSource {
  static const String item = 'item';
  static const String manual = 'manual';
  static const String photo = 'photo';
}

class ContentException implements Exception {
  ContentException(this.message, {this.limitReached = false});

  final String message;

  /// True when the shop has used all its content credits this month.
  final bool limitReached;

  @override
  String toString() => message;
}

String _s(Object? value) => value is String ? value : '';

/// The three parts of the pinned comment under a post.
class PinnedComment {
  const PinnedComment({required this.opener, required this.howToOrder, required this.question});

  factory PinnedComment.fromJson(Object? json) {
    final map = json is Map ? json : const <String, dynamic>{};
    return PinnedComment(
      opener: _s(map['opener']),
      howToOrder: _s(map['how_to_order']),
      question: _s(map['question']),
    );
  }

  final String opener;
  final String howToOrder;
  final String question;

  /// The comment as one text to paste.
  String get text => <String>[opener, howToOrder, question].where((p) => p.trim().isNotEmpty).join('\n');
}

/// One language version of a draft.
class ContentVersion {
  const ContentVersion({
    required this.lang,
    required this.hook,
    required this.headline,
    required this.body,
    required this.cta,
    required this.pinned,
  });

  factory ContentVersion.fromJson(Map<String, dynamic> json) {
    final hook = json['hook'];
    final headline = json['headline'];
    return ContentVersion(
      lang: _s(json['lang']),
      hook: hook is String ? hook : null,
      headline: headline is String ? headline : null,
      body: _s(json['body']),
      cta: _s(json['cta']),
      pinned: PinnedComment.fromJson(json['pinned_comment']),
    );
  }

  final String lang;

  /// Short post only.
  final String? hook;

  /// Full post only.
  final String? headline;
  final String body;
  final String cta;
  final PinnedComment pinned;

  String get languageLabel => lang == ContentLanguage.bn ? 'Bengali' : 'English';

  /// The post as one text to paste (hook or headline, body, call to action).
  String get postText => <String>[hook ?? headline ?? '', body, cta].where((p) => p.trim().isNotEmpty).join('\n\n');

  HookCheck? get hookCheck => hook == null ? null : checkHook(hook!);
}

class ContentCredits {
  const ContentCredits({required this.used, required this.limit});

  factory ContentCredits.fromJson(Object? json) {
    final map = json is Map ? json : const <String, dynamic>{};
    return ContentCredits(
      used: (map['used'] as num?)?.toInt() ?? 0,
      limit: (map['limit'] as num?)?.toInt() ?? 0,
    );
  }

  final int used;
  final int limit;
  int get left => (limit - used) < 0 ? 0 : limit - used;
}

/// An occasion that is on, or about to start, in Bangladesh.
class SeasonInfo {
  const SeasonInfo({required this.nameEn, required this.nameBn, required this.isNow, required this.daysUntil});

  factory SeasonInfo.fromJson(Map<String, dynamic> json) {
    return SeasonInfo(
      nameEn: _s(json['name_en']),
      nameBn: _s(json['name_bn']),
      isNow: json['phase'] == 'now',
      daysUntil: (json['days_until'] as num?)?.toInt() ?? 0,
    );
  }

  final String nameEn;
  final String nameBn;
  final bool isNow;
  final int daysUntil;

  /// "Eid-ul-Adha, in 5 days". The Islamic dates can move by a day, so the count is "about".
  String get label {
    if (isNow) return '$nameEn, on now';
    if (daysUntil <= 1) return '$nameEn, about a day away';
    return '$nameEn, in about $daysUntil days';
  }
}

/// A generated draft: what the generate call returns, or one row of the history.
class ContentDraft {
  const ContentDraft({
    required this.id,
    required this.title,
    required this.kind,
    required this.language,
    required this.versions,
    this.createdAt,
    this.seasons = const <SeasonInfo>[],
    this.credits,
    this.saved = true,
  });

  /// The answer of the generate call.
  factory ContentDraft.fromAnswer(Map<String, dynamic> json) {
    return ContentDraft(
      id: _s(json['id']),
      title: _s(json['title']),
      kind: _s(json['kind']),
      language: _s(json['language']),
      versions: _versions(json['versions']),
      seasons: json['seasons'] is List
          ? (json['seasons'] as List).whereType<Map>().map((m) => SeasonInfo.fromJson(Map<String, dynamic>.from(m))).toList()
          : const <SeasonInfo>[],
      credits: json['credits'] == null ? null : ContentCredits.fromJson(json['credits']),
      saved: json['saved'] != false,
    );
  }

  /// A finished row of content_history.
  factory ContentDraft.fromRow(Map<String, dynamic> row) {
    final result = row['result'];
    final created = row['created_at'];
    return ContentDraft(
      id: _s(row['id']),
      title: _s(row['title']),
      kind: _s(row['kind']),
      language: _s(row['language']),
      versions: result is Map ? _versions(result['versions']) : const <ContentVersion>[],
      createdAt: created is String ? DateTime.tryParse(created)?.toLocal() : null,
    );
  }

  static List<ContentVersion> _versions(Object? raw) {
    if (raw is! List) return const <ContentVersion>[];
    return raw.whereType<Map>().map((m) => ContentVersion.fromJson(Map<String, dynamic>.from(m))).toList();
  }

  final String id;
  final String title;
  final String kind;
  final String language;
  final List<ContentVersion> versions;
  final DateTime? createdAt;
  final List<SeasonInfo> seasons;
  final ContentCredits? credits;

  /// False when the draft could not be stored in the history (it is still shown).
  final bool saved;
}

/// A sample product the owner can tap to fill in the form.
class SampleChip {
  const SampleChip({required this.en, required this.bn});

  factory SampleChip.fromJson(Map<String, dynamic> json) => SampleChip(en: _s(json['en']), bn: _s(json['bn']));

  final String en;
  final String bn;
}

class ChipCategory {
  const ChipCategory({required this.key, required this.nameEn, required this.nameBn, required this.chips});

  factory ChipCategory.fromJson(Map<String, dynamic> json) {
    final chips = json['chips'];
    return ChipCategory(
      key: _s(json['key']),
      nameEn: _s(json['name_en']),
      nameBn: _s(json['name_bn']),
      chips: chips is List ? chips.whereType<Map>().map((m) => SampleChip.fromJson(Map<String, dynamic>.from(m))).toList() : const <SampleChip>[],
    );
  }

  final String key;
  final String nameEn;
  final String nameBn;
  final List<SampleChip> chips;
}

/// Credits and the occasions that are on now.
class ContentStatus {
  const ContentStatus({required this.credits, required this.seasons});

  factory ContentStatus.fromJson(Map<String, dynamic> json) {
    return ContentStatus(
      credits: ContentCredits.fromJson(json['credits']),
      seasons: json['seasons'] is List
          ? (json['seasons'] as List).whereType<Map>().map((m) => SeasonInfo.fromJson(Map<String, dynamic>.from(m))).toList()
          : const <SeasonInfo>[],
    );
  }

  final ContentCredits credits;
  final List<SeasonInfo> seasons;
}
