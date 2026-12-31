import { savedRecord, updateRecord } from '@/services/GameRecords';
export interface Field {
  name: string;
  value: any;
  label: string;
}

export const Settings = {
  fields: [
    {
      name: 'music',
      value: true,
      label: 'Music',
    },
    {
      name: 'sound',
      value: true,
      label: 'Sound',
    },
    {
      name: 'dev_mode',
      value: false,
      label: 'Dev mode',
    },
    {
      name: 'show_fps',
      value: false,
      label: 'Show fps',
    },
  ],
  validateFieldName(name: string) {
    const field = this.fields.find((field: Field) => field.name == name);

    if (!field) {
      throw 'Error setting field';
    }

    return true;
  },
  async setValueByName(name: string, value: any) {
    this.validateFieldName(name);
    try {
      await updateRecord<Field[]>('settings', (previous) =>
        this.fields.map((field) => ({
          ...field,
          value:
            field.name === name
              ? value
              : (previous?.find((f) => f.name === field.name)?.value ?? field.value),
        }))
      );
      return true;
    } catch {
      return false;
    }
  },
  getValueByName(name: string) {
    const fields = this.getFields();
    const field = fields.find((field: Field) => field.name == name);

    if (!field) {
      throw 'Error setting field';
    }

    return field.value;
  },
  getFields() {
    const saved = savedRecord<Field[]>('settings');
    return this.fields.map((field) => ({
      ...field,
      value: saved?.find((f) => f.name === field.name)?.value ?? field.value,
    }));
  },
};
