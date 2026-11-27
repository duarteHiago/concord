// Câmera do celular na call do PC: o celular (na mesma conta) entra na sala do LiveKit como "acompanhante" da
// pessoa, só com a câmera. O LiveKit derruba quem entra de novo com a mesma identidade, então o acompanhante tem
// uma identidade própria, derivada da conta. Quem assiste mostra o vídeo dele no quadro da pessoa.

const SUFFIX = '#cam';

/** Identidade do celular-câmera da conta na sala. */
export const phoneCamIdentity = (userId: string) => `${userId}${SUFFIX}`;

/** De quem é este celular-câmera (null se a identidade é de uma pessoa, não de um acompanhante). */
export const phoneCamOwner = (identity: string): string | null => (identity.endsWith(SUFFIX) ? identity.slice(0, -SUFFIX.length) : null);
