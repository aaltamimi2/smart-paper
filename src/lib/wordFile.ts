const WORD_TYPES = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];

/** What the file picker offers */
export const PAPER_ACCEPT = ['application/pdf', '.pdf', ...WORD_TYPES, '.docx', '.docm', '.doc'].join(',');

export const isWordFile = (file: Pick<File, 'name' | 'type'>) => WORD_TYPES.includes(file.type) || /\.do[ct][xm]?$/i.test(file.name);

export const isPaperFile = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name) || isWordFile(file);
