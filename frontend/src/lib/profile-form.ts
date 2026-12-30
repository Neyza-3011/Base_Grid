export type ProfileUpdateFormData = {
  fullName: string;
  email: string;
  phone: string;
  newPassword: string;
  currentPassword: string;
};

export type ProfileUpdatePayload = {
  full_name: string;
  email: string;
  phone_number: string;
  password?: string;
  current_password?: string;
};

/** Map the editable profile form to the server's /users/me contract. */
export function buildProfileUpdatePayload(formData: ProfileUpdateFormData): ProfileUpdatePayload {
  if (formData.fullName.trim().length === 0) {
    throw new Error("Il nome completo è obbligatorio.");
  }
  if (formData.email.trim().length === 0) {
    throw new Error("L'email è obbligatoria.");
  }
  if (formData.newPassword && formData.currentPassword.trim().length === 0) {
    throw new Error("Inserisci la password attuale per impostarne una nuova.");
  }

  const payload: ProfileUpdatePayload = {
    full_name: formData.fullName.trim(),
    email: formData.email.trim(),
    phone_number: formData.phone.trim(),
  };

  if (formData.newPassword) {
    payload.password = formData.newPassword;
    payload.current_password = formData.currentPassword;
  }

  return payload;
}
