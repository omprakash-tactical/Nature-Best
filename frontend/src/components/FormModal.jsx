import { useRef, useState } from "react";
import { Form, Modal } from "antd";
import { save } from "../utils";

/** Generic create/edit modal. `onSubmit(values)` must return a promise (axios call). */
export default function FormModal({ open, title, initialValues, onClose, onSubmit, onSaved, children, width = 560, okText = "Save" }) {
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);

  // The <Form> inside an antd Modal is mounted one render AFTER `open` turns true (rc-dialog animates in), so calling
  // form.setFieldsValue() from an effect on `open` runs before the form exists and the fields open blank.
  // Instead hand the values to <Form initialValues>: with destroyOnHidden the form is re-created on every open,
  // so each open starts from the latest values the parent passed in.
  const initial = useRef(initialValues);
  initial.current = initialValues;

  const submit = async () => {
    const values = await form.validateFields();
    setBusy(true);
    const r = await save(() => onSubmit(values));
    setBusy(false);
    if (r) {
      onSaved?.(r);
      onClose();
    }
  };

  return (
    <Modal open={open} title={title} onCancel={onClose} onOk={submit} confirmLoading={busy} okText={okText}
           width={width} destroyOnHidden maskClosable={false}>
      <Form form={form} layout="vertical" requiredMark="optional" preserve={false} initialValues={initial.current || undefined}>
        {typeof children === "function" ? children(form) : children}
      </Form>
    </Modal>
  );
}
