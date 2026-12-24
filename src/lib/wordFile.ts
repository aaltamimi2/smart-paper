const WORD_TYPES = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];

/** What the file picker offers next to PDFs */
export const WORD_ACCEPT = [...WORD_TYPES, '.docx', '.docm', '.doc'].join(',');

export const isWordFile = (file: Pick<File, 'name' | 'type'>) => WORD_TYPES.includes(file.type) || /\.do[ct][xm]?$/i.test(file.name);
