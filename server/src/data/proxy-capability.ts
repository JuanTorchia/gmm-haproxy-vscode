/**
 * How HAProxy treats a directive written in a `frontend` when it only applies to
 * backends, or the reverse. By default it warns ("ignored because backend 'x' has
 * no frontend capability") and loads the config; these are the exceptions.
 *
 * Checked with `haproxy -c` on 2.4 to 3.5, in `mode http` and `mode tcp`.
 */

/** Directives HAProxy refuses to load in the other proxy type. */
export const REFUSED_WITHOUT_CAPABILITY: ReadonlySet<string> = new Set([
  'be-unpublished',
  'declare capture',
  'default-server',
  'force-be-switch',
  'hash-preserve-affinity',
  'quic-initial',
  'retry-on',
  'server',
  'server-template',
  'tcp-request connection',
  'tcp-request session',
  'tcp-response content',
  'tcp-response inspect-delay',
  'use-fcgi-app',
  'use-server',
]);

/** From this version on, a flag option in the other proxy type is an "unknown option" error. */
export const FLAG_OPTIONS_REFUSED_SINCE = '3.2';

/** On/off options (`cfg_opts` and `cfg_opts2` in src/proxy.c) that apply to one proxy type only. */
export const FLAG_OPTIONS: ReadonlySet<string> = new Set([
  'option accept-unsafe-violations-in-http-request',
  'option accept-unsafe-violations-in-http-response',
  'option allbackups',
  'option checkcache',
  'option clitcpka',
  'option contstats',
  'option disable-h2-upgrade',
  'option dontlog-normal',
  'option dontlognull',
  'option h1-case-adjust-bogus-client',
  'option h1-case-adjust-bogus-server',
  'option http-drop-request-trailers',
  'option http-drop-response-trailers',
  'option http-ignore-probes',
  'option http-pretend-keepalive',
  'option http-use-proxy-header',
  'option idle-close-on-response',
  'option log-health-checks',
  'option log-separate-errors',
  'option logasap',
  'option persist',
  'option prefer-last-server',
  'option socket-stats',
  'option srvtcpka',
  'option tcp-smart-accept',
  'option tcp-smart-connect',
  'option transparent',
]);

/** Directives HAProxy loads in the other proxy type without a warning. */
export const ACCEPTED_WITHOUT_CAPABILITY: ReadonlySet<string> = new Set(['unique-id-header']);
