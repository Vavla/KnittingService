import { invalid } from '../errors.js';

export function credentials(body: unknown): { login: string; password: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    invalid('INUSER_001', 'Введите логин и пароль.');
  const { login, password } = body as Record<string, unknown>;
  if (typeof login !== 'string' || login.length < 10 || /[^A-Za-z0-9@#_&%$*]/.test(login)) {
    invalid('INUSER_001', 'Логин: не менее 10 символов, латинские буквы, цифры и @ # _ & % $ *.');
  }
  if (
    typeof password !== 'string' ||
    password.length < 10 ||
    /[^A-Za-z0-9@#_&%$*]/.test(password)
  ) {
    invalid('INUSER_002', 'Пароль: не менее 10 символов, латинские буквы, цифры и @ # _ & % $ *.');
  }
  if (!/[0-9]/.test(password)) invalid('INUSER_003', 'Пароль должен содержать хотя бы одну цифру.');
  if (!/[a-z]/.test(password))
    invalid('INUSER_004', 'Пароль должен содержать хотя бы одну строчную латинскую букву.');
  if (!/[A-Z]/.test(password))
    invalid('INUSER_005', 'Пароль должен содержать хотя бы одну прописную латинскую букву.');
  if (!/[@#_&%$*]/.test(password))
    invalid('INUSER_006', 'Пароль должен содержать хотя бы один символ @ # _ & % $ *.');
  return { login, password };
}
