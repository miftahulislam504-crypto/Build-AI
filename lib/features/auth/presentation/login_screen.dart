import 'package:build_ai/core/theme/tokens.dart';
import 'package:build_ai/core/validation/validators.dart';
import 'package:build_ai/core/widgets/app_button.dart';
import 'package:build_ai/core/widgets/app_input.dart';
import 'package:build_ai/core/widgets/glass_card.dart';
import 'package:build_ai/core/widgets/inline_notice.dart';
import 'package:build_ai/features/auth/application/auth_errors.dart';
import 'package:build_ai/features/auth/application/auth_providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show AuthException;

enum _AuthMode { signIn, signUp }

enum _Action { none, email, google }

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();

  _AuthMode _mode = _AuthMode.signIn;
  _Action _active = _Action.none;
  bool _obscure = true;
  NoticeKind? _noticeKind;
  String? _noticeText;

  bool get _isSignUp => _mode == _AuthMode.signUp;
  bool get _busy => _active != _Action.none;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  void _setNotice(NoticeKind? kind, [String? text]) {
    setState(() {
      _noticeKind = kind;
      _noticeText = text;
    });
  }

  Future<void> _run(_Action action, Future<void> Function() task) async {
    setState(() {
      _active = action;
      _noticeKind = null;
      _noticeText = null;
    });
    try {
      await task();
    } on AuthException catch (error) {
      final message = authErrorMessage(code: error.code, message: error.message);
      if (mounted && message != null) _setNotice(NoticeKind.error, message);
    } catch (error) {
      final message = authErrorMessage(message: error.toString());
      if (mounted && message != null) _setNotice(NoticeKind.error, message);
    } finally {
      if (mounted) setState(() => _active = _Action.none);
    }
  }

  Future<void> _submit() async {
    if (_busy) return;
    if (!(_formKey.currentState?.validate() ?? false)) return;

    final repo = ref.read(authRepositoryProvider);
    final email = _email.text.trim();
    final password = _password.text;

    await _run(_Action.email, () async {
      if (_isSignUp) {
        final signedIn = await repo.signUpWithEmail(email: email, password: password);
        if (!signedIn && mounted) {
          _setNotice(
            NoticeKind.info,
            'We sent a confirmation link to $email. Open it, then sign in.',
          );
          setState(() => _mode = _AuthMode.signIn);
        }
      } else {
        await repo.signInWithEmail(email: email, password: password);
      }
    });
  }

  Future<void> _google() async {
    if (_busy) return;
    final repo = ref.read(authRepositoryProvider);
    await _run(_Action.google, repo.signInWithGoogle);
  }

  void _toggleMode() {
    setState(() {
      _mode = _isSignUp ? _AuthMode.signIn : _AuthMode.signUp;
      _noticeKind = null;
      _noticeText = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final hasNotice = _noticeKind != null && _noticeText != null;

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.l),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: GlassCard(
                radius: AppRadius.xl,
                strong: true,
                padding: const EdgeInsets.all(AppSpacing.xl),
                child: AutofillGroup(
                  child: Form(
                    key: _formKey,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        Text('EZ Sales AI', style: text.headlineLarge),
                        const SizedBox(height: AppSpacing.xs),
                        Text(
                          _isSignUp
                              ? 'Create your account.'
                              : 'Sign in to manage your AI sales agent.',
                          style: text.bodyLarge?.copyWith(color: AppColors.gray700),
                        ),
                        const SizedBox(height: AppSpacing.xl),
                        AppButton(
                          label: 'Continue with Google',
                          icon: Icons.account_circle_outlined,
                          style: AppButtonStyle.outlined,
                          loading: _active == _Action.google,
                          onPressed: _busy ? null : _google,
                          expand: true,
                        ),
                        const SizedBox(height: AppSpacing.l),
                        Row(
                          children: <Widget>[
                            const Expanded(child: Divider()),
                            Padding(
                              padding: const EdgeInsets.symmetric(horizontal: AppSpacing.m),
                              child: Text('or', style: text.bodySmall),
                            ),
                            const Expanded(child: Divider()),
                          ],
                        ),
                        const SizedBox(height: AppSpacing.l),
                        TextFormField(
                          controller: _email,
                          keyboardType: TextInputType.emailAddress,
                          textInputAction: TextInputAction.next,
                          autofillHints: const <String>[AutofillHints.email],
                          autocorrect: false,
                          enabled: !_busy,
                          validator: validateEmail,
                          decoration: appInputDecoration(label: 'Email'),
                        ),
                        const SizedBox(height: AppSpacing.m),
                        TextFormField(
                          controller: _password,
                          obscureText: _obscure,
                          textInputAction: TextInputAction.done,
                          autofillHints: <String>[
                            _isSignUp ? AutofillHints.newPassword : AutofillHints.password,
                          ],
                          enabled: !_busy,
                          onFieldSubmitted: (_) => _submit(),
                          validator: (value) => validatePassword(value, isSignUp: _isSignUp),
                          decoration: appInputDecoration(
                            label: 'Password',
                            hint: _isSignUp ? 'At least 8 characters' : null,
                            suffixIcon: IconButton(
                              tooltip: _obscure ? 'Show password' : 'Hide password',
                              icon: Icon(
                                _obscure
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined,
                              ),
                              onPressed: () => setState(() => _obscure = !_obscure),
                            ),
                          ),
                        ),
                        if (hasNotice) ...<Widget>[
                          const SizedBox(height: AppSpacing.m),
                          InlineNotice(kind: _noticeKind!, text: _noticeText!),
                        ],
                        const SizedBox(height: AppSpacing.l),
                        AppButton(
                          label: _isSignUp ? 'Create account' : 'Sign in',
                          loading: _active == _Action.email,
                          onPressed: _busy ? null : _submit,
                          expand: true,
                        ),
                        const SizedBox(height: AppSpacing.s),
                        AppButton(
                          label: _isSignUp
                              ? 'Already have an account? Sign in'
                              : 'New here? Create an account',
                          style: AppButtonStyle.text,
                          onPressed: _busy ? null : _toggleMode,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
