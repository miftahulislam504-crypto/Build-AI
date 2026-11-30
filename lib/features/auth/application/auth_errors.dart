/// Turns a Supabase Auth error into a message for the person using the app.
///
/// [code] is the Supabase error code (for example `invalid_credentials`); [message] is the
/// raw text and is only used when no code is available. Returns null when there is
/// nothing to show (the person cancelled).
String? authErrorMessage({String? code, String? message}) {
  switch (code) {
    case 'invalid_credentials':
      return 'Email or password is incorrect.';
    case 'user_already_exists':
    case 'email_exists':
      return 'An account with this email already exists. Sign in instead.';
    case 'weak_password':
      return 'Choose a stronger password with at least 8 characters.';
    case 'email_not_confirmed':
      return 'Confirm your email first. Check your inbox for the link.';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
    case 'over_sms_send_rate_limit':
      return 'Too many attempts. Wait a few minutes and try again.';
    case 'email_address_invalid':
    case 'validation_failed':
      return 'Enter a valid email address.';
    case 'signup_disabled':
      return 'New accounts are turned off right now.';
    case 'provider_disabled':
    case 'email_provider_disabled':
      return 'This sign-in method is not turned on yet.';
    case 'user_banned':
      return 'This account has been disabled. Contact support.';
  }

  final text = (message ?? '').toLowerCase();
  if (text.contains('invalid login credentials')) {
    return 'Email or password is incorrect.';
  }
  if (text.contains('already registered')) {
    return 'An account with this email already exists. Sign in instead.';
  }
  if (text.contains('email not confirmed')) {
    return 'Confirm your email first. Check your inbox for the link.';
  }
  if (text.contains('rate limit') || text.contains('too many')) {
    return 'Too many attempts. Wait a few minutes and try again.';
  }
  if (text.contains('failed host lookup') ||
      text.contains('socketexception') ||
      text.contains('network') ||
      text.contains('clientexception')) {
    return 'No connection. Check your internet and try again.';
  }
  return 'Something went wrong. Try again.';
}
