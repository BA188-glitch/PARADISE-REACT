export function loginMessage(error) {
  if (error?.status === 429) return 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.'
  if (error?.code === 'email_not_confirmed') return 'Confirme seu e-mail antes de entrar. Confira também a pasta de spam.'
  if (error?.code === 'invalid_credentials') return 'E-mail ou senha incorretos.'
  if (error?.status >= 500 || error?.status === 0 || error?.name === 'AuthRetryableFetchError' || error instanceof TypeError) {
    return 'Não foi possível conectar ao serviço de login. Verifique sua conexão e tente novamente em alguns minutos.'
  }
  return 'Não foi possível entrar. Tente novamente ou recupere sua senha.'
}
