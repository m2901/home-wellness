const USES_TUM = ['Brother', 'Sister', 'Sibling', 'Spouse', 'Child', 'Friend'];

/** Whether to say "tum" rather than the more formal "aap". */
export const usesTum = (relationshipType: string) => USES_TUM.includes(relationshipType);
