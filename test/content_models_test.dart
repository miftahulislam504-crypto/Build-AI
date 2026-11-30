import 'package:build_ai/features/content/domain/content.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> shortVersion({String lang = 'bn', String hook = 'ঈদে নতুন পাঞ্জাবি খুঁজছেন?'}) => <String, dynamic>{
      'lang': lang,
      'hook': hook,
      'body': 'সুতির নরম কাপড়ে তৈরি।\n\nকলারে এমব্রয়ডারি।',
      'cta': 'অর্ডার করতে মেসেজ করুন।',
      'pinned_comment': <String, dynamic>{
        'opener': 'দাম ১৪৫০ টাকা।',
        'how_to_order': 'ইনবক্সে মেসেজ দিন।',
        'question': 'আপনার প্রিয় রং কোনটা?',
      },
    };

void main() {
  test('the answer of the generate call becomes a draft', () {
    final draft = ContentDraft.fromAnswer(<String, dynamic>{
      'ok': true,
      'id': 'd1',
      'title': 'Cotton Panjabi',
      'kind': 'short_post',
      'language': 'both',
      'versions': <dynamic>[shortVersion(), shortVersion(lang: 'en', hook: 'Looking for a new panjabi?')],
      'seasons': <dynamic>[
        <String, dynamic>{'key': 'eid_ul_adha', 'name_en': 'Eid-ul-Adha', 'name_bn': 'ঈদুল আযহা', 'phase': 'upcoming', 'days_until': 5},
      ],
      'credits': <String, dynamic>{'used': 4, 'limit': 60, 'left': 56},
      'saved': true,
    });
    expect(draft.versions.map((v) => v.lang), <String>['bn', 'en']);
    expect(draft.versions[0].languageLabel, 'Bengali');
    expect(draft.versions[1].languageLabel, 'English');
    expect(draft.credits?.left, 56);
    expect(draft.seasons.single.label, 'Eid-ul-Adha, in about 5 days');
    expect(draft.saved, isTrue);
  });

  test('a post copies as hook, body and call to action; the pinned comment as its three parts', () {
    final v = ContentVersion.fromJson(shortVersion());
    expect(v.postText, 'ঈদে নতুন পাঞ্জাবি খুঁজছেন?\n\nসুতির নরম কাপড়ে তৈরি।\n\nকলারে এমব্রয়ডারি।\n\nঅর্ডার করতে মেসেজ করুন।');
    expect(v.pinned.text, 'দাম ১৪৫০ টাকা।\nইনবক্সে মেসেজ দিন।\nআপনার প্রিয় রং কোনটা?');
  });

  test('the hook check of a version follows the 125 character rule', () {
    expect(ContentVersion.fromJson(shortVersion()).hookCheck?.over, isFalse);
    final long = ContentVersion.fromJson(shortVersion(hook: 'ঈদে নতুন পাঞ্জাবি খুঁজছেন? ' * 8));
    expect(long.hookCheck?.over, isTrue);
    expect(long.hookCheck?.suggestion, isNotNull);
    final full = ContentVersion.fromJson(<String, dynamic>{...shortVersion(), 'hook': null, 'headline': 'ঈদের পাঞ্জাবি'});
    expect(full.hookCheck, isNull);
    expect(full.postText.startsWith('ঈদের পাঞ্জাবি'), isTrue);
  });

  test('a history row opens as a draft with its date', () {
    final draft = ContentDraft.fromRow(<String, dynamic>{
      'id': 'd2',
      'title': 'Saree',
      'kind': 'full_post',
      'language': 'bn',
      'created_at': '2026-11-25T06:00:00Z',
      'result': <String, dynamic>{
        'versions': <dynamic>[<String, dynamic>{...shortVersion(), 'hook': null, 'headline': 'শাড়ি'}],
      },
    });
    expect(draft.title, 'Saree');
    expect(draft.versions.single.headline, 'শাড়ি');
    expect(draft.createdAt, isNotNull);
    // A row with no result (it should not be listed, but must not crash the screen).
    expect(ContentDraft.fromRow(<String, dynamic>{'id': 'x'}).versions, isEmpty);
  });

  test('credits never go below zero, and a missing answer reads as none', () {
    expect(const ContentCredits(used: 70, limit: 60).left, 0);
    expect(ContentCredits.fromJson(null).limit, 0);
  });

  test('an occasion says how far away it is, never an exact date', () {
    const now = SeasonInfo(nameEn: 'Eid-ul-Fitr', nameBn: 'ঈদুল ফিতর', isNow: true, daysUntil: 0);
    const tomorrow = SeasonInfo(nameEn: 'Eid-ul-Fitr', nameBn: 'ঈদুল ফিতর', isNow: false, daysUntil: 1);
    expect(now.label, 'Eid-ul-Fitr, on now');
    expect(tomorrow.label, 'Eid-ul-Fitr, about a day away');
  });

  test('chips and categories are read, and bad entries are skipped', () {
    final category = ChipCategory.fromJson(<String, dynamic>{
      'key': 'fashion',
      'name_en': 'Fashion',
      'name_bn': 'ফ্যাশন',
      'chips': <dynamic>[
        <String, dynamic>{'en': 'Saree', 'bn': 'শাড়ি'},
        'not a chip',
      ],
    });
    expect(category.chips.length, 1);
    expect(category.chips.single.bn, 'শাড়ি');
  });

  test('labels', () {
    expect(ContentKind.label(ContentKind.shortPost), 'Short post');
    expect(ContentKind.label(ContentKind.fullPost), 'Full post');
    expect(ContentLanguage.label(ContentLanguage.both), 'Bengali and English');
  });
}
