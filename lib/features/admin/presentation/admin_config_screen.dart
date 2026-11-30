import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/choice_group.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/admin/application/admin_providers.dart';
import 'package:build_ai/features/admin/domain/admin.dart';
import 'package:build_ai/features/admin/presentation/admin_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// The data the Content Generator and the Ad Plan Generator read: season dates (a day either way for the
/// moon), the ad benchmark ranges, and the Ads Manager notes.
class AdminConfigScreen extends ConsumerStatefulWidget {
  const AdminConfigScreen({super.key});

  @override
  ConsumerState<AdminConfigScreen> createState() => _AdminConfigScreenState();
}

class _AdminConfigScreenState extends ConsumerState<AdminConfigScreen> {
  static const Map<String, String> _sections = <String, String>{
    'advantage_plus': 'Advantage+',
    'messages': 'Messages campaigns',
    'pixel': 'Pixel',
    'reels': 'Reels',
    'learning_and_scaling': 'Learning and scaling',
  };

  bool _busy = false;

  void _reload() => ref.invalidate(adminConfigProvider);

  Future<void> _save(Future<void> Function() action, String done) async {
    setState(() => _busy = true);
    final ok = await runAdminAction(context, action, done: done);
    if (mounted) setState(() => _busy = false);
    if (ok) _reload();
  }

  Future<void> _editBenchmark(AdminBenchmark b) async {
    final v = await promptFields(
      context,
      title: '${b.metric} (${b.category})',
      message: 'Unit: ${b.unit == 'percent' ? 'percent' : 'taka'}. Mark it measured only when it comes from real Ads Manager numbers.',
      fields: <AdminField>[
        AdminField('Low', initial: '${b.low}'),
        AdminField('High', initial: '${b.high}'),
        AdminField('Basis', hint: 'placeholder or measured', initial: b.basis),
        AdminField('Note', initial: b.note, maxLength: 300),
      ],
      confirmLabel: 'Save',
    );
    if (v == null || !mounted) return;
    final low = double.tryParse(v[0]);
    final high = double.tryParse(v[1]);
    if (low == null || high == null || (v[2] != 'placeholder' && v[2] != 'measured')) {
      adminSnack(context, 'Low and high must be numbers. Basis is placeholder or measured.');
      return;
    }
    await _save(
      () => ref.read(adminRepositoryProvider).updateBenchmark(
            AdminBenchmark(metric: b.metric, category: b.category, low: low, high: high, unit: b.unit, basis: v[2], note: v[3]),
          ),
      'Benchmark saved.',
    );
  }

  Future<void> _editSection(AdminKnowledgePack pack, String key) async {
    final v = await promptFields(
      context,
      title: _sections[key] ?? key,
      message: 'Saving publishes version ${pack.version + 1} and every new plan uses it. Write plain sentences; every number in the text '
          'becomes a number a plan may use.',
      fields: <AdminField>[
        AdminField('Text', initial: pack.sections[key] ?? '', lines: 8, maxLength: 4000),
        const AdminField('Checked against Ads Manager (note)', hint: 'For example: checked on 28 Nov 2026', maxLength: 300),
      ],
      confirmLabel: 'Publish',
    );
    if (v == null || v[0].isEmpty || !mounted) return;
    await _save(
      () async {
        await ref.read(adminRepositoryProvider).publishPack(<String, String>{key: v[0]}, v[1]);
      },
      'Published as the new version.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final config = ref.watch(adminConfigProvider);
    final text = Theme.of(context).textTheme;

    return ScreenScaffold(
      title: 'Config',
      subtitle: 'Seasons, ad benchmarks and Ads Manager notes',
      onBack: () => context.go('/more/admin'),
      children: <Widget>[
        adminAsync<AdminConfig>(
          config,
          onRetry: _reload,
          builder: (c) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Season dates', style: text.titleMedium),
              const SizedBox(height: AppSpacing.xs),
              Text('Islamic dates depend on the moon. Move a season by a day when the moon was seen early or late.',
                  style: text.bodySmall?.copyWith(color: AppColors.gray500)),
              const SizedBox(height: AppSpacing.s),
              for (final s in c.seasons)
                AdminCard(
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(child: Text(s.nameEn, style: text.titleSmall)),
                        if (!s.active) const StatusBadge(label: 'Off'),
                      ],
                    ),
                    const SizedBox(height: AppSpacing.s),
                    ChoiceGroup<int>(
                      options: const <int>[-1, 0, 1],
                      selected: s.dateAdjustDays,
                      labelOf: (d) => d == 0 ? 'On time' : (d < 0 ? 'A day earlier' : 'A day later'),
                      onChanged: (d) {
                        if (_busy || d == s.dateAdjustDays) return;
                        _save(() => ref.read(adminRepositoryProvider).adjustSeason(s.key, d), 'Season moved.');
                      },
                    ),
                  ],
                ),
              const SizedBox(height: AppSpacing.xl),
              Text('Ad benchmarks', style: text.titleMedium),
              const SizedBox(height: AppSpacing.xs),
              Text('Ranges shown in an ad plan. A plan always labels them as estimates.', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
              const SizedBox(height: AppSpacing.s),
              for (final b in c.benchmarks)
                AdminCard(
                  onTap: _busy ? null : () => _editBenchmark(b),
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(child: Text('${b.metric} - ${b.category}', style: text.titleSmall)),
                        StatusBadge(label: b.basis, filled: b.basis == 'measured'),
                      ],
                    ),
                    Text('${b.low} to ${b.high} ${b.unit == 'percent' ? 'percent' : 'taka'}', style: text.bodyMedium),
                    if (b.note.isNotEmpty) Text(b.note, style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                  ],
                ),
              const SizedBox(height: AppSpacing.xl),
              Text('Ads Manager notes', style: text.titleMedium),
              const SizedBox(height: AppSpacing.xs),
              if (c.pack == null)
                Text('No version is published yet.', style: text.bodyMedium)
              else ...<Widget>[
                Text('Version ${c.pack!.version}, checked ${c.pack!.asOf}. ${c.pack!.sourceNote}', style: text.bodySmall?.copyWith(color: AppColors.gray500)),
                const SizedBox(height: AppSpacing.s),
                for (final entry in _sections.entries)
                  AdminCard(
                    children: <Widget>[
                      Text(entry.value, style: text.titleSmall),
                      const SizedBox(height: AppSpacing.xs),
                      Text(c.pack!.sections[entry.key] ?? 'Not written yet.', style: text.bodyMedium, maxLines: 4, overflow: TextOverflow.ellipsis),
                      const SizedBox(height: AppSpacing.s),
                      AppButton(label: 'Edit and publish', style: AppButtonStyle.outlined, onPressed: _busy ? null : () => _editSection(c.pack!, entry.key)),
                    ],
                  ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
