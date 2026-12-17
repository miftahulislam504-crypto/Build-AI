import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/core/widgets/key_value_row.dart';
import 'package:build_ai/core/widgets/screen_scaffold.dart';
import 'package:build_ai/core/widgets/status_badge.dart';
import 'package:build_ai/features/fraud/application/fraud_providers.dart';
import 'package:build_ai/features/fraud/domain/fraud.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// Check a phone number against the EZ Sales AI network before shipping.
class FraudScreen extends ConsumerStatefulWidget {
  const FraudScreen({super.key});

  @override
  ConsumerState<FraudScreen> createState() => _FraudScreenState();
}

class _FraudScreenState extends ConsumerState<FraudScreen> {
  final _phone = TextEditingController();
  bool _busy = false;
  String? _error;
  String? _thanks;
  FraudCheck? _result;
  FraudStatus? _status;

  @override
  void initState() {
    super.initState();
    _loadStatus();
  }

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _loadStatus() async {
    try {
      final status = await ref.read(fraudRepositoryProvider).status();
      if (mounted) setState(() => _status = status);
    } on FraudException {
      // The count is only a hint. A failed read does not stop a check.
    }
  }

  Future<void> _check() async {
    if (_busy) return;
    final phone = _phone.text.trim();
    if (phone.isEmpty) {
      setState(() => _error = 'Enter a phone number.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _thanks = null;
    });
    try {
      final result = await ref.read(fraudRepositoryProvider).check(phone);
      if (!mounted) return;
      setState(() {
        _result = result;
        _status = FraudStatus(lookupsLeft: result.lookupsLeft, lookupsLimit: result.lookupsLimit);
      });
    } on FraudException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _report(FraudCheck result) async {
    final sent = await showDialog<bool>(context: context, builder: (_) => _ReportDialog(phone: result.phone));
    if (sent == true && mounted) {
      setState(() => _thanks = 'Thank you. Your report was sent and will be reviewed.');
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final result = _result;
    final status = _status;

    return ScreenScaffold(
      title: 'Fraud check',
      subtitle: 'Check a phone number before you ship',
      onBack: () => context.go('/more'),
      children: <Widget>[
        const InlineNotice.info(
          'EZ Sales AI shops share only how many parcels were delivered, cancelled or returned for a '
          'phone number. No names, addresses or shop names are shared. A flag is a warning for you, '
          'never a block. Your AI agent checks every order by itself.',
        ),
        const SizedBox(height: AppSpacing.l),
        TextField(
          controller: _phone,
          keyboardType: TextInputType.phone,
          textInputAction: TextInputAction.search,
          maxLength: 20,
          onSubmitted: (_) => _check(),
          decoration: appInputDecoration(label: 'Phone number', hint: '01712345678'),
        ),
        const SizedBox(height: AppSpacing.s),
        AppButton(label: 'Check number', icon: Icons.search, loading: _busy, onPressed: _check),
        if (status != null) ...<Widget>[
          const SizedBox(height: AppSpacing.s),
          Text(
            'Checks left today: ${status.lookupsLeft} of ${status.lookupsLimit}',
            style: text.bodySmall?.copyWith(color: AppColors.gray500),
          ),
        ],
        if (_error != null) ...<Widget>[
          const SizedBox(height: AppSpacing.l),
          InlineNotice.error(_error!),
        ],
        if (_thanks != null) ...<Widget>[
          const SizedBox(height: AppSpacing.l),
          InlineNotice.info(_thanks!),
        ],
        if (result != null) ...<Widget>[
          const SizedBox(height: AppSpacing.xl),
          _ResultCard(result: result, onReport: () => _report(result)),
        ],
      ],
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({required this.result, required this.onReport});

  final FraudCheck result;
  final VoidCallback onReport;

  static String headline(FraudLevel level) {
    return switch (level) {
      FraudLevel.flagged => 'Flagged: several cancelled parcels',
      FraudLevel.history => 'Some history, not flagged',
      FraudLevel.unknown => 'No history in the network yet',
    };
  }

  static String explanation(FraudLevel level) {
    return switch (level) {
      FraudLevel.flagged =>
        'Other shops had parcels to this number cancelled. This is a warning, not a block: '
            'the decision is yours. You could confirm the order by phone first, or ask for an advance.',
      FraudLevel.history =>
        'Other shops sent parcels to this number. The cancelled count is below the warning level.',
      FraudLevel.unknown =>
        'Nobody has reported a parcel to this number yet. That does not mean the customer is safe or unsafe.',
    };
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final flagged = result.level == FraudLevel.flagged;

    return Container(
      padding: const EdgeInsets.all(AppSpacing.l),
      decoration: BoxDecoration(
        border: Border.all(color: flagged ? AppColors.black : AppColors.gray300, width: flagged ? 1.5 : 1),
        borderRadius: BorderRadius.circular(AppRadius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Wrap(
            spacing: AppSpacing.s,
            runSpacing: AppSpacing.s,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              Text(result.phone, style: text.titleMedium),
              StatusBadge(label: flagged ? 'Flagged' : (result.level == FraudLevel.history ? 'History' : 'No history'), filled: flagged),
            ],
          ),
          const SizedBox(height: AppSpacing.s),
          Text(headline(result.level), style: text.titleSmall),
          const SizedBox(height: AppSpacing.xs),
          Text(explanation(result.level), style: text.bodyMedium),
          const SizedBox(height: AppSpacing.m),
          const Divider(),
          KeyValueRow(label: 'Delivered', value: '${result.delivered}'),
          const Divider(),
          KeyValueRow(label: 'Cancelled', value: '${result.cancelled}'),
          const Divider(),
          KeyValueRow(label: 'Returned', value: '${result.returned}'),
          if (result.total > 0) ...<Widget>[
            const Divider(),
            const SizedBox(height: AppSpacing.s),
            AppButton(label: 'Report a problem with this result', icon: Icons.flag_outlined, style: AppButtonStyle.outlined, onPressed: onReport),
          ],
        ],
      ),
    );
  }
}

class _ReportDialog extends ConsumerStatefulWidget {
  const _ReportDialog({required this.phone});

  final String phone;

  @override
  ConsumerState<_ReportDialog> createState() => _ReportDialogState();
}

class _ReportDialogState extends ConsumerState<_ReportDialog> {
  final _message = TextEditingController();
  final _contact = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _message.dispose();
    _contact.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final message = _message.text.trim();
    if (message.isEmpty) {
      setState(() => _error = 'Write what is wrong, in a few words.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(fraudRepositoryProvider).appeal(phone: widget.phone, message: message, contact: _contact.text);
      if (mounted) Navigator.of(context).pop(true);
    } on FraudException catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Report a problem'),
      content: SizedBox(
        width: 380,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              const Text(
                'Use this if the result looks wrong, or if a customer tells you it is. We keep only a '
                'scrambled form of the number and your message, and we look at it by hand.',
              ),
              const SizedBox(height: AppSpacing.m),
              TextField(
                controller: _message,
                maxLength: 1000,
                maxLines: 4,
                decoration: appInputDecoration(label: 'What is wrong?', hint: 'For example: the customer says these orders were not theirs'),
              ),
              const SizedBox(height: AppSpacing.s),
              TextField(
                controller: _contact,
                maxLength: 200,
                decoration: appInputDecoration(label: 'How can we reach you or the customer? (optional)'),
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: AppSpacing.s),
                InlineNotice.error(_error!),
              ],
            ],
          ),
        ),
      ),
      actions: <Widget>[
        TextButton(onPressed: _busy ? null : () => Navigator.of(context).pop(false), child: const Text('Cancel')),
        TextButton(onPressed: _busy ? null : _send, child: Text(_busy ? 'Sending' : 'Send')),
      ],
    );
  }
}
