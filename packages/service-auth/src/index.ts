export {
  DEFAULT_TTL_SECONDS,
  SERVICE_TOKEN_AUDIENCE,
  SERVICE_TOKEN_ISSUER,
  ServiceTokenError,
  deriveServiceTokenKey,
  signServiceToken,
  verifyServiceToken,
  type ServiceTokenClaims,
  type ServiceTokenErrorReason,
  type SignOptions,
  type VerifyOptions,
} from "./service-token.js";
