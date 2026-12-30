const CONTACT = import.meta.env.VITE_CONTACT_EMAIL || null

const Contact = () => (CONTACT ? <a href={`mailto:${CONTACT}`}>{CONTACT}</a> : <>contact address not set yet</>)

export default Contact
