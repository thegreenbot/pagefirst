import styles from "./app-home.module.css";

export function NewPageForm({ action }: { action: (formData: FormData) => void | Promise<void> }) {
  return (
    <form action={action} className={styles.newPageForm}>
      <label>
        Page title
        <input name="title" type="text" placeholder="Untitled" />
      </label>
      <button type="submit" className={styles.primaryButton}>Create</button>
    </form>
  );
}
